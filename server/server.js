// Owner: Time And Time Studio
// Date: 2026-09-22 20:55 +0700

const http = require('http');
const { handleRequest } = require('./router');

const DEFAULT_PORT = parseInt(process.env.TMG_PORT || '8652', 10) || 8652;
const PORT_SCAN_LIMIT = 20;

// Starts the HTTP server on startPort; when that port is busy the next
// ones are tried (up to PORT_SCAN_LIMIT) so `tmg` keeps working next to
// another running instance. Resolves with { server, port }.
function startServer(startPort = DEFAULT_PORT) {
  return new Promise((resolve, reject) => {
    let port = startPort;
    let remaining = PORT_SCAN_LIMIT;

    const attempt = () => {
      const server = http.createServer((req, res) => {
        handleRequest(req, res);
      });

      server.once('error', (err) => {
        if (err.code === 'EADDRINUSE' && process.env.TMG_STRICT_PORT !== '1' && remaining > 1) {
          remaining--;
          port++;
          attempt();
        } else if (err.code === 'EADDRINUSE') {
          reject(new Error('No free port found between ' + startPort + ' and ' + (startPort + PORT_SCAN_LIMIT - 1)));
        } else {
          reject(err);
        }
      });

      server.listen(port, '127.0.0.1', () => {
        resolve({ server, port });
      });
    };

    attempt();
  });
}

if (require.main === module) {
  let shuttingDown = false;
  startServer().then(({ server, port }) => {
    console.log(`TMG Studio server running on http://localhost:${port}`);
    const shutdown = async (signal) => {
      if (shuttingDown) return;
      shuttingDown = true;
      console.log(`TMG server shutting down (${signal})`);
      const forceExit = setTimeout(() => process.exit(1), 9000);
      forceExit.unref();
      try { await require('./process').shutdownAll(7000); } catch (error) {
        console.error('Could not stop TMG child processes cleanly:', error.message);
      }
      server.close(() => {
        clearTimeout(forceExit);
        process.exit(0);
      });
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    };
    process.on('SIGINT', () => { void shutdown('SIGINT'); });
    process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
  }).catch((err) => {
    console.error('Server error:', err.message);
    process.exit(1);
  });
}

module.exports = { startServer };
