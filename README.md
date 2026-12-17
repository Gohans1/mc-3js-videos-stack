# mc-3js-videos-stack

Photoreal and Minecraft films built with Three.js. Shared code lives in packages/, films in films/, the photoreal starter for new films in templates/real-film/ (default since 2026-12-08), and the legacy Minecraft starter in templates/film/.

## Get started

Follow [INSTALL.md](INSTALL.md) (or run `bun run skills get core --ref setup` for the AI playbook):

```bash
uv pip install --system -r scripts/requirements.txt
bun run setup --profile real-film
bun run setup:check --profile real-film --json
bun run new-film <name>
```

Read [AGENTS.md](AGENTS.md) for repo instructions. Run `bun run help` for commands, `bun run skills get core` for the workflow, or add `--ref contract` for the film contract.

For legacy Minecraft films, run `bun run setup --vault-zip <core.zip> --vault-zip <heavy.zip>` and `bun run new-film <name> --template film [port]`.

Run `bun run studio:lite --detach` (or `bun run studio --detach` for the full 3D Studio) from the film folder, and verify liveness with `bun run studio:lite --status` on Windows. Check the picture and sound, and open the rendered frames before reporting completion.

## Resources

The [filmmaking skill](.claude/skills/gohans-3js-videos-skills/SKILL.md) covers creative direction and shared rules. AGENTS.md maps the repo.

vault.json separates lightweight assets in the repo from the larger asset vault.
