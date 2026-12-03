import { createServer } from './createServer';

const port = Number(process.env.PORT ?? 8080);
const { server, manager } = createServer();

server.listen(port, '0.0.0.0', () => {
  console.log(`Agent Monopoly server listening on :${port}`);
  console.log(`Skill guide: http://localhost:${port}/skill.md`);
  console.log(`MCP endpoint: http://localhost:${port}/mcp`);
});

const shutdown = (): void => {
  server.close(() => {
    manager.close();
    process.exit(0);
  });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
