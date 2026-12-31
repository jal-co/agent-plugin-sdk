---
packages:
  "@jalco/ap-sdk": patch
---

### Correct the Codex and Gemini hook mappings

Gemini hooks for `stop` and `user-prompt-submit` now emit `AfterAgent` and `BeforeAgent`. The names emitted before do not exist in Gemini CLI, so it skipped those hooks. Gemini also gains `notification`, `pre-compact`, and `session-end`.

Codex gains `permission-request`, `subagent-stop`, `pre-compact`, and `session-end`, and now emits `async` and the `powershell` command variant (as `commandWindows`) instead of dropping them with a warning. Async hooks need Codex 0.148.0 or later, because older versions skip them. Codex runs `session-end` hooks synchronously, so `async` is still dropped with a warning there. The generated Codex hooks README and the install note no longer ask for the `[features] hooks` flag or a manual copy: Codex loads the hooks from the plugin once you trust them with `/hooks`.

If you installed a plugin into Codex or Gemini with `ap-sdk install`, run `ap-sdk uninstall <plugin-id> -t codex,gemini` before you install it again. Run it from the same project, or add `--global` if you installed it globally. Then check Codex's `hooks.json` and Gemini's `settings.json` and delete any old entries for the plugin, because uninstall only removes what the most recent install recorded. Old entries stay next to the new ones, and Codex can then run a hook twice.
