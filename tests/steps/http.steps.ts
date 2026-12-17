import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { After, Before, Then, When } from '@cucumber/cucumber';
import { createApp } from '../../src/app.ts';

let server: Server;
let baseUrl: string;
let response: Response | undefined;

// Each scenario gets its own server on a free port.
Before(async () => {
  response = undefined;
  server = await new Promise<Server>((resolve) => {
    const s = createApp().listen(0, () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

After(async () => {
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
});

When('I call GET {word}', async (path: string) => {
  response = await fetch(`${baseUrl}${path}`);
});

Then('the response status is {int}', (expected: number) => {
  assert.ok(response, 'No request was made');
  assert.equal(response.status, expected);
});
