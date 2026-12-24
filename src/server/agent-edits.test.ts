import { describe, expect, it, vi } from 'vitest';

import { createAgentActivity } from './agent-activity';
import { agentEditsPlugin, type ModuleLike, nearestStoryFiles } from './agent-edits';

const isStory = (file: string) => file.includes('.stories.');
const module = (file: string, ...importers: ModuleLike[]): ModuleLike => ({ file, importers });

describe('nearestStoryFiles', () => {
  it('is the story file itself, or the nearest one up the imports', () => {
    const entry = module('/virtual');
    const headerStories = module('/src/Header.stories.ts', entry);
    const header = module('/src/Header.tsx', headerStories);
    const buttonStories = module('/src/Button.stories.ts', entry);
    const button = module('/src/Button.tsx', buttonStories, header);
    const css = module('/src/button.css', button);
    expect(nearestStoryFiles('/src/Button.stories.ts', [buttonStories], isStory)).toEqual(['/src/Button.stories.ts']);
    expect(nearestStoryFiles('/src/button.css', [css], isStory)).toEqual(['/src/Button.stories.ts']);
    expect(nearestStoryFiles('/src/Header.tsx', [header], isStory)).toEqual(['/src/Header.stories.ts']);
  });

  it("prefers the file's own stories when a barrel file puts every story as near", () => {
    const names = ['Alert', 'Badge', 'Button', 'Card', 'Dialog', 'Field', 'Grid'];
    const barrel = module('/src/index.ts', ...names.map((name) => module(`/src/${name}/${name}.stories.tsx`)));
    const nearest = (file: string) => nearestStoryFiles(file, [module(file, barrel)], isStory);
    expect(nearest('/src/Button/Button.tsx')).toEqual(['/src/Button/Button.stories.tsx']);
    expect(nearest('/src/Card/CardTitle.tsx')).toEqual(['/src/Card/Card.stories.tsx']);
    expect(nearest('/src/theme.ts')).toEqual([]);
  });

  it('ends on import cycles, and on files no story imports', () => {
    const a: { file: string; importers: ModuleLike[] } = { file: '/a.ts', importers: [] };
    a.importers.push(module('/b.ts', a));
    expect(nearestStoryFiles('/a.ts', [a], isStory)).toEqual([]);
    expect(nearestStoryFiles('/README.md', [], isStory)).toEqual([]);
  });
});

describe('agentEditsPlugin', () => {
  const update = (activity: ReturnType<typeof createAgentActivity>) => {
    const plugin = agentEditsPlugin(activity, {
      cwd: '/repo',
      stories: async () => ({
        'button--primary': { title: 'Button', name: 'Primary', importPath: './src/Button.stories.ts' },
      }),
    });
    const stories = module('/repo/src/Button.stories.ts');
    const server = {
      moduleGraph: { getModulesByFile: () => new Set([module('/repo/src/Button.tsx', stories)]) },
    };
    return (plugin.handleHotUpdate as unknown as (context: unknown) => unknown)({
      file: '/repo/src/Button.tsx',
      server,
    });
  };

  it('reports an edit only while an agent is active, and leaves the update alone', async () => {
    const activity = createAgentActivity();
    expect(update(activity)).toBeUndefined();
    await Promise.resolve();
    expect(activity.presence()).toEqual([]);
    activity.contact();
    expect(update(activity)).toBeUndefined();
    await vi.waitFor(() =>
      expect(activity.presence()).toEqual([{ storyId: 'button--primary', state: 'working', label: 'Editing' }]),
    );
  });
});
