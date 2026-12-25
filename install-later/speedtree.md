# SpeedTree Modeler and dcc-mcp-speedtree

**Recommendation: skip.** Procedural trees written in our own code (see `reference-repos/SamG-Coder__ProcThreeTree.md`) cost nothing, are seeded and need no other program. Think about SpeedTree again only if a film needs a hero tree filling the frame for several seconds and neither those trees nor a scanned model from the asset scripts is good enough.

- **What it is:** SpeedTree is Unity's paid tree modelling program, used in films and games. `dcc-mcp-speedtree` lets an AI build a tree graph and export it from an installed, licensed SpeedTree.
- **Who would use it:** an AI through a command-line gateway, with the owner checking the tree in the program.
- **Judged version:** [dcc-mcp/dcc-mcp-speedtree](https://github.com/dcc-mcp/dcc-mcp-speedtree) 0.1.8, commit `42a01f7ffde8c6179aaaefe9ca1408e418d4a727`, 2026-12-21. Its README calls the adapter experimental and says its own sample pictures are geometry studies, not finished trees.
- **Cost:** a paid subscription with revenue limits. [Unity's product page](https://unity.com/en/products/speedtree) listed Indie at 19 USD a month for under 100,000 USD of revenue on 2026-12-25; other Unity pages showed different prices, so check before buying. The tree library costs extra.
- **Size:** the adapter's source is 6.4 MB. SpeedTree itself was not downloaded.
- **Licence:** the adapter is MIT. SpeedTree output falls under Unity's terms, which were not reviewed for redistribution of models in a public repository.

## Install (steps not run)

1. Buy and install SpeedTree Modeler from Unity.
2. Put the adapter in its own Python environment, so that the Python of the computer stays as it is. Needs Python 3.9 or newer:

   ```powershell
   python -m venv C:\tools\speedtree-mcp
   C:\tools\speedtree-mcp\Scripts\python -m pip install dcc-mcp-speedtree
   ```

3. Install the `dccmcp` command from the official release of `dcc-mcp/dcc-mcp-cli`. Its installer script changes the user `Path`. Read it first.
4. Set `DCC_MCP_SPEEDTREE_EXECUTABLE` to `SpeedTree_Modeler.exe`, start `C:\tools\speedtree-mcp\Scripts\dcc-mcp-speedtree`, then run `dccmcp --gateway local list`.

## Check and remove

`C:\tools\speedtree-mcp\Scripts\dcc-mcp-speedtree-doctor` reports whether the Modeler is found. To remove: delete the folder `C:\tools\speedtree-mcp`, which also holds the adapter's own dependency `dcc-mcp-core`, delete `dccmcp` and its `Path` entry, uninstall SpeedTree, cancel the subscription.

## Risks

An account, a subscription, a local service that runs commands for an AI, and models that may not be allowed in a public repository.
