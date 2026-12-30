// A minimal ACP agent on stdio, for the test that starts a real child process.
/* global process, console, setInterval */
import { Readable, Writable } from 'node:stream';

import { agent, methods, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk';

if (process.argv[2] === 'crash') {
  console.error('missing API key');
  process.exit(3);
}

// Never answers: a process that is still starting.
if (process.argv[2] === 'hang') setInterval(() => {}, 1000);
else
  agent({ name: 'stdio-agent' })
    .onRequest(methods.agent.initialize, () => ({ protocolVersion: PROTOCOL_VERSION, agentCapabilities: {} }))
    .onRequest(methods.agent.session.new, () => ({ sessionId: `pid-${process.pid}` }))
    .onRequest(methods.agent.session.prompt, async ({ params, client }) => {
      await client.notify(methods.client.session.update, {
        sessionId: params.sessionId,
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: process.env.FAKE_REPLY ?? '' } },
      });
      return { stopReason: 'end_turn' };
    })
    .connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
