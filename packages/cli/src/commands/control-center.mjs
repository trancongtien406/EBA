import path from 'node:path';
import { startControlCenter } from '../../../control-center/index.mjs';
import { CliError, EXIT } from '../core.mjs';

export default {
  name: 'control-center',
  summary: 'start the optional local Control Center (127.0.0.1 only, bearer token, read-mostly dashboard)',
  usage: 'eba control-center [--workspace <dir>] [--port <n>]',
  options: { workspace: { type: 'string', description: 'workspace directory (default: --dir or cwd)' }, port: { type: 'string', description: 'port on 127.0.0.1 (default: random free port)' } },
  async run({ opts, out, ws, signal }) {
    const port = opts.port === undefined ? 0 : Number(opts.port);
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new CliError(`invalid --port "${opts.port}"`, EXIT.VALIDATION);
    const workspace = path.resolve(opts.workspace || ws);
    let cc;
    try { cc = await startControlCenter({ workspace, port, host: '127.0.0.1' }); }
    catch (e) { throw new CliError(`control center failed to start: ${e.message}`, EXIT.VALIDATION); }
    out.line(`EBA Control Center listening on ${cc.url} (loopback only)`);
    out.line(`workspace: ${workspace}`);
    if (cc.token) { out.line(`access token (shown once): ${cc.token}`); out.line('open the URL, paste the token on the sign-in screen. Set EBA_CC_TOKEN to choose your own.'); }
    out.line('Ctrl+C to stop.');
    await new Promise((resolve) => {
      const stop = () => resolve();
      process.once('SIGINT', stop); process.once('SIGTERM', stop);
      if (signal) signal.addEventListener('abort', stop, { once: true });
    });
    await cc.close();
    return { exitCode: 0, url: cc.url, workspace };
  },
};
