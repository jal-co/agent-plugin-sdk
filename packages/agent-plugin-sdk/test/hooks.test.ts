import { describe, expect, it } from "vitest";
import { build, definePlugin, defineHook } from "../src/index.js";
import type { HarnessBuild, HookEvent, OutputFile } from "../src/index.js";

function fileMap(files: OutputFile[]): Map<string, string> {
  return new Map(files.map((f) => [f.path, f.content]));
}
function harness(builds: HarnessBuild[], id: string): Map<string, string> {
  return fileMap(builds.find((x) => x.harness === id)!.files);
}

describe("hooks emission across harnesses", () => {
  const plugin = definePlugin({
    id: "hooky",
    description: "hooks test",
    hooks: [
      defineHook({
        event: "pre-tool-use",
        matcher: "EnterPlanMode",
        command: "plannotator improve-context",
        timeout: 5,
      }),
      defineHook({
        event: "stop",
        command: { bash: "plannotator", powershell: "plannotator.exe" },
        timeout: 345600,
        comment: "open review UI",
      }),
    ],
  });
  const builds = build(plugin);

  it("Claude: hooks/hooks.json with matcher-wrapped PascalCase events", () => {
    const cfg = JSON.parse(harness(builds, "claude").get("hooks/hooks.json")!);
    expect(cfg.hooks.PreToolUse[0]).toEqual({
      matcher: "EnterPlanMode",
      hooks: [{ type: "command", command: "plannotator improve-context", timeout: 5 }],
    });
    expect(cfg.hooks.Stop[0]).toEqual({
      hooks: [{ type: "command", command: "plannotator", timeout: 345600 }],
    });
  });

  it("async: Claude and Codex emit the native flag; others warn + omit it", () => {
    const p = definePlugin({
      id: "async-hook",
      description: "fire-and-forget notify",
      hooks: [
        defineHook({
          event: "stop",
          command: "notify.sh",
          timeout: 5,
          async: true,
        }),
      ],
    });
    const b = build(p);
    for (const id of ["claude", "codex"]) {
      const native = b.find((x) => x.harness === id)!;
      const cfg = JSON.parse(fileMap(native.files).get("hooks/hooks.json")!);
      expect(cfg.hooks.Stop[0].hooks[0]).toEqual({
        type: "command",
        command: "notify.sh",
        timeout: 5,
        async: true,
      });
      expect(native.warnings.some((w) => w.type === "unsupported-option")).toBe(
        false,
      );
    }
    // Copilot has no confirmed async slot → warn + omit (event still maps).
    const copilot = b.find((x) => x.harness === "copilot")!;
    expect(
      copilot.warnings.some(
        (w) => w.type === "unsupported-option" && w.option === "async",
      ),
    ).toBe(true);
  });

  it("async: Codex omits it on SessionEnd, which always runs synchronously", () => {
    const b = build(
      definePlugin({
        id: "async-end",
        description: "async session end",
        hooks: [
          defineHook({ event: "session-end", command: "bye.sh", async: true }),
          // Reaching SessionEnd through an override is the same event.
          defineHook({
            event: "stop",
            command: "bye.sh",
            async: true,
            harness: { codex: { event: "SessionEnd" } },
          }),
        ],
      }),
    ).find((x) => x.harness === "codex")!;
    const cfg = JSON.parse(fileMap(b.files).get("hooks/hooks.json")!);
    expect(cfg.hooks.SessionEnd).toEqual([
      { hooks: [{ type: "command", command: "bye.sh" }] },
      { hooks: [{ type: "command", command: "bye.sh" }] },
    ]);
    const warnings = b.warnings.filter(
      (w) => w.type === "unsupported-option" && w.option === "async",
    );
    expect(warnings).toHaveLength(2);
    expect((warnings[0] as { details: string }).details).toContain("SessionEnd");
  });

  it("Codex: hooks/hooks.json with the Windows variant + a README", () => {
    const f = harness(builds, "codex");
    const cfg = JSON.parse(f.get("hooks/hooks.json")!);
    expect(cfg.hooks.Stop[0].hooks[0]).toEqual({
      type: "command",
      command: "plannotator",
      commandWindows: "plannotator.exe",
      timeout: 345600,
    });
    // Hooks load from the plugin and are on by default, so the README covers
    // trust and must not ask for the old feature flag.
    const readme = f.get("hooks/README.md")!;
    expect(readme).toContain("/hooks");
    expect(readme).not.toContain("[features]");
  });

  it("Pi & OpenCode: no hook config, an unsupported-feature warning instead", () => {
    for (const id of ["pi", "opencode"]) {
      const b = builds.find((x) => x.harness === id)!;
      const f = harness(builds, id);
      expect([...f.keys()].some((k) => k.includes("hooks.json"))).toBe(false);
      expect(
        b.warnings.some(
          (w) => w.type === "unsupported-feature" && w.feature === "hooks",
        ),
      ).toBe(true);
    }
  });
});

// The proof: reconstruct plannotator's real hook artifacts from one definition.
describe("reproduces plannotator's actual hook files", () => {
  // Authored portably: plan review wired to Claude's ExitPlanMode (PermissionRequest)
  // and Codex's Stop — the exact divergence plannotator hand-maintains.
  const plannotator = definePlugin({
    id: "plannotator",
    description: "Interactive Plan Review.",
    hooks: [
      defineHook({
        event: "pre-tool-use",
        matcher: "EnterPlanMode",
        command: "plannotator improve-context",
        timeout: 5,
      }),
      defineHook({
        event: "pre-tool-use",
        matcher: "ExitPlanMode",
        command: "plannotator",
        timeout: 345600,
        harness: { claude: { event: "PermissionRequest" }, codex: { event: "Stop", matcher: undefined } },
      }),
    ],
  });
  const builds = build(plannotator);

  it("matches apps/hook/hooks/hooks.json (Claude) exactly", () => {
    const cfg = JSON.parse(harness(builds, "claude").get("hooks/hooks.json")!);
    expect(cfg).toEqual({
      hooks: {
        PreToolUse: [
          {
            matcher: "EnterPlanMode",
            hooks: [{ type: "command", command: "plannotator improve-context", timeout: 5 }],
          },
        ],
        PermissionRequest: [
          {
            matcher: "ExitPlanMode",
            hooks: [{ type: "command", command: "plannotator", timeout: 345600 }],
          },
        ],
      },
    });
  });

  it("matches apps/codex Stop hook exactly", () => {
    const cfg = JSON.parse(harness(builds, "codex").get("hooks/hooks.json")!);
    // EnterPlanMode has no Codex meaning; plan review maps to Stop (no matcher).
    expect(cfg.hooks.Stop).toEqual([
      { hooks: [{ type: "command", command: "plannotator", timeout: 345600 }] },
    ]);
  });
});

describe("portable hook event mapping", () => {
  const EVENTS: HookEvent[] = [
    "pre-tool-use",
    "post-tool-use",
    "stop",
    "user-prompt-submit",
    "session-start",
    "notification",
    "permission-request",
    "subagent-stop",
    "pre-compact",
    "session-end",
  ];

  // The native event each harness emits per portable event. `null` means the
  // harness has no equivalent, so the hook is dropped with a warning.
  const EXPECTED: Record<string, Record<HookEvent, string | null>> = {
    claude: {
      "pre-tool-use": "PreToolUse",
      "post-tool-use": "PostToolUse",
      stop: "Stop",
      "user-prompt-submit": "UserPromptSubmit",
      "session-start": "SessionStart",
      notification: "Notification",
      "permission-request": "PermissionRequest",
      "subagent-stop": "SubagentStop",
      "pre-compact": "PreCompact",
      "session-end": "SessionEnd",
    },
    codex: {
      "pre-tool-use": "PreToolUse",
      "post-tool-use": "PostToolUse",
      stop: "Stop",
      "user-prompt-submit": "UserPromptSubmit",
      "session-start": "SessionStart",
      notification: null,
      "permission-request": "PermissionRequest",
      "subagent-stop": "SubagentStop",
      "pre-compact": "PreCompact",
      "session-end": "SessionEnd",
    },
    gemini: {
      "pre-tool-use": "BeforeTool",
      "post-tool-use": "AfterTool",
      stop: "AfterAgent",
      "user-prompt-submit": "BeforeAgent",
      "session-start": "SessionStart",
      notification: "Notification",
      "permission-request": null,
      "subagent-stop": null,
      "pre-compact": "PreCompress",
      "session-end": "SessionEnd",
    },
  };

  for (const [id, expected] of Object.entries(EXPECTED)) {
    for (const event of EVENTS) {
      const native = expected[event];
      it(`${id}: ${event} → ${native ?? "dropped with a warning"}`, () => {
        const b = build(
          definePlugin({
            id: "events",
            description: "one hook",
            hooks: [defineHook({ event, matcher: "m", command: "run.sh" })],
          }),
        ).find((x) => x.harness === id)!;
        const raw = fileMap(b.files).get("hooks/hooks.json");
        const dropped = b.warnings
          .filter((w) => w.type === "unsupported-option" && w.option === "event")
          .flatMap((w) => ("items" in w ? (w.items ?? []) : []));
        if (native === null) {
          expect(raw).toBeUndefined();
          expect(dropped).toEqual([event]);
        } else {
          expect(JSON.parse(raw!)).toEqual({
            hooks: {
              [native]: [
                { matcher: "m", hooks: [{ type: "command", command: "run.sh" }] },
              ],
            },
          });
          expect(dropped).toEqual([]);
        }
      });
    }
  }
});
