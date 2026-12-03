/**
 * Test fixture: a project that customises sidebar labels with `sidebar.renderLabel`.
 *
 * The addon makes sidebar story rows draggable onto collection pages without touching this slot, so this
 * label must still render (and the rows must still drag). The browser checks drag sidebar rows
 * with this label in place (`scripts/check-collection-add.mjs`, `check-collection-columns.mjs`).
 */
import React from 'react';

import { addons } from 'storybook/manager-api';

addons.setConfig({
  sidebar: {
    renderLabel: (item) =>
      item.type === 'story'
        ? React.createElement('span', { 'data-project-label': item.id, title: item.name }, item.name)
        : item.name,
  },
});
