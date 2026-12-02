# A Remote is a window into a Base: a separate, limited view, and the only one seen from the network

Status: accepted (2026-11-30); specified in ../features/remote/SPEC.md, not implemented yet

A Mission runs for hours on the Commander's home machine while the Commander is elsewhere: a Human Checkpoint asked in the first minutes waits the whole day, and the next Mission cannot be started until they are back. The Commander also runs a second, unrelated system on a work machine. We decided that the machine a system runs on is its **Base**, and that another device never becomes a second copy of that system: it opens a **Remote**, a view of the Missions of one Base. Everything a Remote shows lives on the Base; a Remote keeps nothing, and two systems are never joined or synchronised. This follows [ADR-0013](0013-export-and-import.md): configuration still leaves a system only as an Export.

A Remote is a view of its own, not the existing pages made to fit a small screen. It has three screens (the Missions, one Mission, the start of a Mission) and offers only what concerns Missions: following them, answering a Human Checkpoint, Retry from Needs Attention, Stop, Resume, Dismiss, running and stopping a Side Slot, and starting a Mission from an existing Assembly. Which view a device gets is decided by where it is, not by the size of its screen: the full system (the Universe, the clock, the editors, Export and Import) is available only at the Base, and the Remote is the only thing reachable from the network. The line is real, not cosmetic: from the network the actions of the editors cannot be performed at all.

## Considered Options

- **A window into the Base, as a separate limited view (chosen)**: one place where state lives, so nothing can drift apart. The Universe and the editors stay free of the limits of a phone, and a phone never loads the 3D picture. The picture model of [ADR-0018](0018-one-picture-model-for-every-view.md) already expects further views of a Mission; a plain list of Slots is one. What a lost phone can do is narrowed to actions on Missions. Costs a second Mission screen: every new action on a Mission has to be added in two places.
- **One responsive UI, the same everywhere**: nothing is built twice, and a second laptop would get the editors. Rejected: the Mission page is built around the Universe, which is heavy or absent on a phone, and the whole system, the Hangar included, would be open to every device on the network.
- **State synchronised between systems**: each device would run its own system and Missions would be shared between them. Rejected: a Mission is tied to the disk, the Checkouts and the credentials of the machine it runs on, and ADR-0013 already decided that the system syncs nothing.

## Consequences

- A second laptop gets the same Remote as a phone, only wider. To change a Unit, an Assembly or a Project Profile the Commander sits at the Base.
- A Mission can now be started from a place other than its Assembly: the Remote has no editor, so its Missions screen starts one. At the Base, starting a Mission stays where [ADR-0003](0003-missions-ui.md) put it.
- Actions that only make sense at the Base (opening a file in an editor) are absent from the Remote.
