import type { PermissionAsk } from './types';

export interface PermissionQueueOptions {
  /** Called with the request to show now, or `undefined` once an answer leaves none. */
  shown(ask: PermissionAsk | undefined): void;
  /** Called when a request is answered, or refused with `null`, before the next one is shown. */
  settled?(ask: PermissionAsk, optionId: string | null): void;
}

/** The permission requests of one turn: an agent can make several at once, the user answers one at a time. */
export interface PermissionQueue {
  /** Adds a request; resolves with the option chosen, or `null` when it is refused. */
  ask(ask: PermissionAsk): Promise<string | null>;
  /** Answers the request shown, with one of its options or `null`. `false` when it is not the one shown. */
  answer(requestId: string, optionId: string | null): boolean;
  /** Refuses every request left, without showing any. */
  refuseAll(): void;
}

interface Pending {
  ask: PermissionAsk;
  resolve: (optionId: string | null) => void;
}

export function createPermissionQueue({ shown, settled }: PermissionQueueOptions): PermissionQueue {
  const pending: Pending[] = [];

  const settle = ({ ask, resolve }: Pending, optionId: string | null): void => {
    resolve(optionId);
    settled?.(ask, optionId);
  };

  return {
    ask(ask) {
      return new Promise((resolve) => {
        pending.push({ ask, resolve });
        if (pending.length === 1) shown(ask);
      });
    },
    answer(requestId, optionId) {
      const ask = pending[0]?.ask;
      if (ask?.requestId !== requestId) return false;
      if (optionId !== null && !ask.options.some((option) => option.optionId === optionId)) return false;
      settle(pending.shift()!, optionId);
      shown(pending[0]?.ask);
      return true;
    },
    refuseAll() {
      for (const refused of pending.splice(0)) settle(refused, null);
    },
  };
}
