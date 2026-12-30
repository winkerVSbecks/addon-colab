/** The waiting part of `colab-wait` (`wait.ts`), apart from the process it runs in. */
import { setTimeout as sleep } from 'node:timers/promises';

import { COLAB_AGENT_INBOX_ENDPOINT } from './agent-inbox';

/** A Storybook that was there and is gone is probably restarting. */
const RESTART_TRIES = 24;

/** The text for the agent once there are comments; undefined when waiting is over without any. */
export async function waitForComments({
  url,
  session,
  ended = false,
  retryMs = 5000,
}: {
  url: string;
  session?: string;
  /** The session is over: ends its wait rather than starting one. */
  ended?: boolean;
  retryMs?: number;
}): Promise<string | undefined> {
  if (ended && !session) return undefined;
  const post = async (body: unknown) => {
    const response = await fetch(new URL(COLAB_AGENT_INBOX_ENDPOINT, url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return response.ok ? ((await response.json()) as { status?: string; text?: string }) : undefined;
  };
  if (ended) {
    await post({ action: 'end', session }).catch(() => {});
    return undefined;
  }
  let tries = 0;
  for (;;) {
    let answer;
    try {
      answer = await post({ action: 'wait', session });
      tries = RESTART_TRIES;
    } catch {
      // No Storybook to begin with: nothing to wait for.
      if (tries-- <= 0) return undefined;
      await sleep(retryMs);
      continue;
    }
    if (answer?.status === 'comments') return answer.text;
    // Replaced by the session's next wait, or an answer from something that is not CoLab.
    if (answer?.status !== 'timeout') return undefined;
  }
}
