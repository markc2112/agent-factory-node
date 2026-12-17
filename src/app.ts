import express from 'express';

// Builds the app without starting a server, so the BDD tests can start it on a free port.
export function createApp() {
  const app = express();
  app.use(express.json());

  app.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  return app;
}
