import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const source = process.argv[2];
const {createDevServer} = await import(pathToFileURL(join(source, 'frontend/dev-server.mjs')));
createDevServer({
  root: join(source, 'frontend/rose-pulse-react/dist'),
  upstream: 'http://127.0.0.1:8759',
  uploadRoot: process.env.UPLOAD_DIR
}).listen(8758, '127.0.0.1');
