#!/usr/bin/env node
import { main } from '../packages/cli/src/index.mjs';

main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
