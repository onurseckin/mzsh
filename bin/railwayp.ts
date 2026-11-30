#!/usr/bin/env bun
import { RailwaypCli } from '../src/cli/railwayp/railwayp-cli';
import {
  registerTerminalSignalTraps,
  restoreTerminalState,
} from '../src/infrastructure/terminal-cleanup';

const unregister = registerTerminalSignalTraps({
  exitOnSignal: true,
  exitCodeOnSignal: 0,
});

try {
  const cli = new RailwaypCli();
  const exitCode = await cli.run(process.argv.slice(2));
  unregister();
  restoreTerminalState();
  process.exit(exitCode);
} catch (error: unknown) {
  unregister();
  restoreTerminalState();
  const message = error instanceof Error ? error.message : 'Unknown error';
  console.error('railwayp error:', message);
  process.exit(1);
}
