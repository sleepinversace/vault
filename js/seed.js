// First-run notes: the folder layout from the "local AI brain" guide.
export const SEED = {
  folders: ['00-Inbox', '01-About-Me', '02-Projects', '03-Reference', '04-Outputs', '05-Daily', '06-System'],
  notes: {
    '00-Inbox/Welcome.md': `Your notes, offline, on this device. Nothing is sent anywhere.

## The basics
- **New note**: the + button, or Ctrl/⌘ + Alt + N
- **Find anything**: type in the search box, or press Ctrl/⌘ + K
- **Edit / read**: the Edit button, double-click the page, or Ctrl/⌘ + E
- **Link notes**: type \`[[\` and pick a note. Links to notes that don't exist yet create them when clicked.
- **Tags**: write #idea anywhere. Click a tag to see every note with it.
- **Tasks**: \`- [ ] something\` makes a box you can tick while reading.

## The graph
Press **Graph** (Ctrl/⌘ + G) to see how everything connects. Each colour is a folder.
Hover a note to light up its neighbours, drag to rearrange, scroll to zoom, double-click to fit.

Start with the [[System-Map]], or open today's note with the calendar button.

#start
`,
    '06-System/System-Map.md': `What this brain is and where the truth lives.

- **Vault** (this app): full documents. See [[Project-Index]].
- **Memory bank**: short durable facts, recalled first by agents.
- **Machines**: list each one and its role in [[Agent-Registry]].

Agents: recall first, then open only the notes the answer points to. When finished, follow [[Wrap-Up]].

#system
`,
    '06-System/Agent-Registry.md': `| Agent | Machine | May write |
|---|---|---|
| Claude Code | main laptop | 02-Projects, 04-Outputs, [[AccessLog]] |

#system
`,
    '06-System/Wrap-Up.md': `When I say "wrap up":
1. Save one status fact to the memory bank.
2. Update the project note if something durable changed (use [[Project-Note-Template]]).
3. Log any vault writes in [[AccessLog]].
4. Report in three lines.

#system
`,
    '06-System/Project-Note-Template.md': `- **What it is**:
- **State**:
- **Done**:
- **Next**:
- **Where the work is**:
- **How to run it**:
- **Decisions**:
- **Gotchas**:

#system #template
`,
    '06-System/AccessLog.md': `#system
`,
    '02-Projects/Project-Index.md': `One line per project.

- [[Vault]]: offline notes app that replaces Obsidian
`,
    '02-Projects/Vault.md': `- **What it is**: offline-first notes app, my replacement for Obsidian
- **State**: in use
- **Next**:
  - [ ] Link it to a folder on my desktop
  - [ ] Import my old notes

See [[System-Map]].

#project
`,
    '01-About-Me/Context.md': `Who I am, my work, my priorities. Linked from [[System-Map]].
`,
  },
};
