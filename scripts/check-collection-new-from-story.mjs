// "New collection…" in the Add to collection menu, on a project with no collections yet: one step
// creates a collection (named after the story's component unless renamed) with the open story in it,
// and the notification opens it.
// Run with `pnpm check:browser collection-new-from-story`.
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { check, done, launch, SB, waitForCollection } from './collection-lib.mjs';

const DIR = process.env.COLLECTION_DIR;
const files = () => (existsSync(DIR) ? readdirSync(DIR).filter((file) => file.endsWith('.json')) : []);
// Start as a brand-new project; other checks leave their collection behind.
for (const file of files()) rmSync(join(DIR, file));

const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });
await page.goto(`${SB}/?path=/story/example-button--primary`);
await page.getByRole('switch', { name: 'Add to collection' }).click();
await page.getByText('No collections yet').waitFor({ timeout: 10000 });
check('with no collections, the menu says so', true);

await page.getByRole('button', { name: 'New collection…' }).click();
const input = page.getByRole('textbox', { name: 'Collection name' });
await input.waitFor({ timeout: 5000 });
check("the name defaults to the story's component", (await input.inputValue()) === 'Button', await input.inputValue());
check('the dialog offers to create and add', await page.getByRole('button', { name: 'Create and add' }).isVisible());
await input.press('Enter');

const notification = page.getByText('Added to Button');
await notification.waitFor({ timeout: 8000 }).catch(() => undefined);
const created = files();
check('one collection file is created', created.length === 1, created);
const file = created[0] && JSON.parse(readFileSync(join(DIR, created[0]), 'utf8'));
check('… named Button', file?.name === 'Button', file?.name);
check(
  '… with the open story in it',
  file?.items?.length === 1 && file.items[0].storyId === 'example-button--primary',
  file?.items,
);
check('a confirmation notification is shown', await notification.isVisible());
await notification.click();
await page.waitForURL(/colab-collection-button--collection/, { timeout: 8000 }).catch(() => undefined);
check('clicking it opens the new collection', page.url().includes('colab-collection-button--collection'), page.url());
await waitForCollection(page, 1);

check('no page errors', errors.length === 0, errors);
await browser.close();
for (const name of files()) rmSync(join(DIR, name));
done();
