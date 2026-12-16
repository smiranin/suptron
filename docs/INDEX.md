# Index

The table of contents of this knowledge base: one line per document. `GLOSSARY.md` is not listed.

## ADR

- adr/0001-suptron-poc.md: Build the POC as a generic Assembly runner: LLM Core over reusable Units
- adr/0002-assembly-editors.md: Edit Assemblies on a clock-shaped canvas, Units and Project Profiles as forms
- adr/0003-missions-ui.md: Watch a Mission on the same clock the Assembly was built on, with the transcript beside it
- adr/0004-robot-vocabulary.md: Name the product Suptron and give the main domain nouns a combining-robot vocabulary
- adr/0005-workspaces.md: A Project declares its Workspace kind; git is one kind, not a prerequisite
- adr/0006-core-resolutions.md: The Core decides in the Commander's place before a Mission waits for them
- adr/0007-handover-and-the-reading-core.md: A Pilot hands over with a Status; the Core trusts it and reads only where asked
- adr/0008-resume-and-waiting-for-usage.md: A Stopped Mission can be resumed; a usage limit is waited out
- adr/0009-loops-inside-loops.md: A later Loop renews the Loops inside it and may pass done Slots by
- adr/0010-the-publisher-watches-the-pull-request.md: The publisher watches the Pull Request until it is ready to merge
- adr/0011-sub-pilots-and-side-slots.md: Work attached to a Slot is a Sub-pilot or a Side Slot, never a parallel Slot
- adr/0012-outer-folders.md: A Project Profile may list Outer Folders that its Pilots may write to
- adr/0013-export-and-import.md: Configuration moves between machines and people only as an Export file
- adr/0014-universe-beside-the-clock.md: Show a running Mission as a Universe, and keep the clock for the Assembly editor
- adr/0015-three-js-in-one-module.md: Draw the Universe with three.js, kept inside one module, with no engine-neutral adapter
- adr/0016-a-fleet-not-a-robot.md: The first Universe is a fleet around a monolith, because that is what free models can build
- adr/0017-three-js-without-a-react-layer.md: Drive three.js directly, with no React layer between the application and the scene
- adr/0018-one-picture-model-for-every-view.md: One immutable picture model feeds every view of a Mission; nothing is flagged or cached
- adr/0019-a-remote-is-a-window-into-a-base.md: A Remote is a window into a Base: a separate, limited view, and the only one seen from the network
- adr/0020-private-network-instead-of-a-login.md: A Base is reached over the Commander's private network; the system has no login and is never public
- adr/0021-two-doors-in-one-process.md: The server has two doors: the full one for the Base, and a second port that holds only what a Remote may do
- adr/0022-own-pages-by-the-browsers-mark.md: A request is accepted from the system's own pages by the browser's mark, with no token and no configured address
- adr/0023-side-slots-that-ask.md: A Side Slot may ask an earlier Pilot, ask the Commander, and be switched off for one Mission
- adr/0024-usage-is-read-from-the-account.md: Usage is read from the account, not computed from tokens; a Slot shows a Share

## Other

- api.md: The server's HTTP API: its two doors and what each one serves
