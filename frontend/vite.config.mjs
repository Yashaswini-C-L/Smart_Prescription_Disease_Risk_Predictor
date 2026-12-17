import { createLogger, defineConfig, loadEnv, transformWithOxc } from 'vite';
import { fileURLToPath } from 'node:url';

const logger = createLogger();
const logError = logger.error.bind(logger);
logger.error = (message, options) => {
  // Vite's proxy error may include a medicine query.
  if (String(message).includes('proxy error')) logError('Local API is unavailable.');
  else logError(message, options);
};

export default defineConfig(({ mode, command }) => {
  const preview = mode === 'ddi';
  const { REACT_APP_API_URL } = loadEnv(mode, process.cwd(), 'REACT_APP_API_URL');
  const api = preview ? '/api' : REACT_APP_API_URL ||
    (command === 'build' ? '/api' : 'http://localhost:5000/api');

  return {
    customLogger: logger,
    define: { 'process.env.REACT_APP_API_URL': JSON.stringify(api) },
    optimizeDeps: { rolldownOptions: { moduleTypes: { '.js': 'jsx' } } },
    plugins: [preview && {
      name: 'ddi-preview-entry',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.headers.accept?.includes('text/html') && !req.url.startsWith('/api/')) req.url = '/ddi-preview.html';
          next();
        });
      }
    }, {
      name: 'member1-jsx-in-js', enforce: 'pre',
      transform(code, id) {
        if (/\/src\/.*\.js$/.test(id.replaceAll('\\', '/'))) {
          return transformWithOxc(code, id, { lang: 'jsx', jsx: { runtime: 'automatic' } });
        }
      }
    }],
    server: preview ? {
      host: '127.0.0.1', port: 5173, strictPort: true,
      proxy: { '/api': { target: 'http://127.0.0.1:5001', changeOrigin: false } }
    } : { port: 3000, strictPort: true },
    build: preview ? {
      outDir: 'dist-ddi',
      rolldownOptions: { input: fileURLToPath(new URL('./ddi-preview.html', import.meta.url)) }
    } : { outDir: 'build' }
  };
});
