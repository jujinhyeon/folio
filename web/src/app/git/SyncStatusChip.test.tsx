// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { SpaceGitInfo } from '@shared/contracts';
import { SyncStatusChip } from './SyncStatusChip';

const git = (status: SpaceGitInfo['status']): SpaceGitInfo => ({
  repoUrl: null, branch: 'main', rootPath: '', status, ahead: 0, behind: 0,
  lastSyncAt: null, lastSyncByName: null, lastSyncByEmail: null, lastError: null,
});

it('shows nothing next to the name of a space that has no remote', () => {
  const { container } = render(<SyncStatusChip git={git('local')} />);
  expect(container.innerHTML).toBe('');
});
