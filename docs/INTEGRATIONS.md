# AI tool integrations

KeyPulse deliberately exposes one stable local event contract instead of
parsing private log formats. Any tool, IDE extension or hook can publish a
state with the bundled command:

```sh
npm run event -- --provider codex --session task-42 --state thinking
npm run event -- --provider codex --session task-42 --state tool-running
npm run event -- --provider codex --session task-42 --state waiting-approval
npm run event -- --provider codex --session task-42 --state done
```

For Claude Code hooks, call `keypulse-event` from the hook commands and map
Claude's hook type to a KeyPulse state. For an IDE extension, POST the same
JSON described in the main README. `eventId` must be unique; `providerId` and
`sessionId` are the internal values used by selected conversation bindings.
Integrations should also include `softwareId`, `title` and `conversationUrl`.
That lets the control panel show a named conversation choice and match a pasted
link to the same live session; users do not type provider or session IDs.

A pasted link identifies a conversation, but the link itself does not expose
private runtime state. The corresponding hook, IDE extension or API adapter
must still publish lifecycle events. Until it does, the selected binding is
shown as waiting for its software adapter rather than pretending the state is
known.

Recommended lifecycle:

| Tool observation | KeyPulse state |
|---|---|
| Prompt submitted / model running | `thinking` |
| Shell, edit, search or MCP tool begins | `tool-running` |
| Permission dialog opens | `waiting-approval` |
| Model asks a question | `waiting-user` |
| Turn completes | `done` |
| Turn fails | `error` |
| Tool closes or heartbeat expires | `offline` |

The CLI reads the locally protected token file; scripts do not need to embed
the token in source code.
