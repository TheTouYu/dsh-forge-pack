#!/usr/bin/env node
import { main } from '../lib/lab/cli.mjs';

process.exitCode = await main(process.argv.slice(2));
