import { runQc } from "../../scripts/review/qc.ts";

process.exit(await runQc(process.argv.slice(2)));
