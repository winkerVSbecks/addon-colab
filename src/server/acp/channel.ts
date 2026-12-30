import {
  AGENT_RUN_OPERATIONS,
  AGENT_RUNS_CHANGED,
  AGENT_RUNS_REQUEST,
  AGENT_RUNS_RESPONSE,
  MAX_THREADS_PER_SEND,
  type AgentRunOperation,
  type AgentRunOperations,
  type AgentRunsRequest,
  type AgentRunsResponseBody,
} from '../../agent-runs';
import { type ChannelLike, decodeCollectionMessage, encodeCollectionMessage } from '../../channel';
import { type AgentService, AgentServiceError } from './service';

const MAX_ID_LENGTH = 200;
/** The detail stays in the terminal: it can hold paths of this machine. */
const INTERNAL_ERROR = 'The dev server could not do that. Its terminal says why.';

type Handlers = {
  [Op in AgentRunOperation]: (args: Record<string, unknown>) => Promise<AgentRunOperations[Op]['result']>;
};

class InvalidInput extends Error {}

/** Registers the handlers; returns a function that removes them. */
export function registerAgentRuns(channel: ChannelLike, service: AgentService): () => void {
  const handlers = handlersFor(service);

  const onRequest = async (request: AgentRunsRequest): Promise<void> => {
    const id = request?.id;
    if (typeof id !== 'string') return;
    const respond = (body: AgentRunsResponseBody): void =>
      channel.emit(AGENT_RUNS_RESPONSE, { id, payload: encodeCollectionMessage(body) } satisfies AgentRunsRequest);

    const body = decodeCollectionMessage<{ op?: unknown; args?: unknown }>(request.payload);
    const op = body?.op as AgentRunOperation;
    if (!body || typeof body !== 'object' || !AGENT_RUN_OPERATIONS.includes(op)) {
      respond({ success: false, error: `Unknown agent operation "${String(body?.op)}"`, code: 'UNKNOWN_OPERATION' });
      return;
    }
    const args = body.args ?? {};
    try {
      if (typeof args !== 'object' || Array.isArray(args)) invalid('args: expected an object');
      respond({ success: true, result: await handlers[op](args as Record<string, unknown>) });
    } catch (error) {
      if (error instanceof AgentServiceError) {
        respond({ success: false, error: error.message, code: error.code });
      } else if (error instanceof InvalidInput) {
        respond({ success: false, error: error.message, code: 'INVALID_INPUT' });
      } else {
        console.error(`[addon-colab] agent operation "${op}" failed`, error);
        respond({ success: false, error: INTERNAL_ERROR, code: 'INTERNAL' });
      }
    }
  };

  channel.on(AGENT_RUNS_REQUEST, onRequest);
  const unsubscribe = service.subscribe((state) => channel.emit(AGENT_RUNS_CHANGED, encodeCollectionMessage(state)));
  return () => {
    channel.off(AGENT_RUNS_REQUEST, onRequest);
    unsubscribe();
  };
}

/** What a page sends is checked here, before the service sees it. */
function handlersFor(service: AgentService): Handlers {
  return {
    state: async () => service.state(),
    async send({ collectionId, threadIds, agentId }) {
      if (!isId(collectionId)) invalid('collectionId: expected a collection id');
      if (!Array.isArray(threadIds) || threadIds.length === 0 || !threadIds.every(isId)) {
        invalid('threadIds: expected one or more thread ids');
      }
      if ((threadIds as string[]).length > MAX_THREADS_PER_SEND) {
        invalid(`threadIds: at most ${MAX_THREADS_PER_SEND} threads at a time`);
      }
      if (agentId !== undefined && !isId(agentId)) invalid('agentId: expected an agent id');
      const runs = await service.send({
        collectionId: collectionId as string,
        threadIds: threadIds as string[],
        agentId: agentId as string | undefined,
      });
      return { runs };
    },
    async stop({ runId }) {
      if (!isId(runId)) invalid('runId: expected a run id');
      return { stopped: service.stop(runId as string) };
    },
    async stopAll({ collectionId }) {
      if (!isId(collectionId)) invalid('collectionId: expected a collection id');
      service.stopAll(collectionId as string);
      return { stopped: true };
    },
    async transcript({ collectionId, threadId }) {
      if (!isId(collectionId) || !isId(threadId)) invalid('collectionId and threadId: expected ids');
      return { entries: service.transcript({ collectionId: collectionId as string, threadId: threadId as string }) };
    },
    async answerPermission({ runId, requestId, optionId }) {
      if (!isId(runId) || !isId(requestId)) invalid('runId and requestId: expected ids');
      if (optionId !== null && !isId(optionId)) invalid('optionId: expected an option id or null');
      return { answered: service.answerPermission(runId as string, requestId as string, optionId as string | null) };
    },
  };
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH;
}

function invalid(message: string): never {
  throw new InvalidInput(message);
}
