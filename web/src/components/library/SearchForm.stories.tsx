import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, useState } from 'react';
import { expect, fn, userEvent, within } from 'storybook/test';
import { SearchForm } from './SearchForm';

const meta = {
  title: 'Library/SearchForm',
  component: SearchForm,
  args: {
    query: '',
    mode: 'keyword',
    groupIds: ['default'],
    groups: [
      { group_id: 'default', name: 'default', builtin: true },
      { group_id: 'all', name: 'all', builtin: true },
      { group_id: 'travel', name: '旅行', builtin: false },
    ],
    allowEmptyGroups: false,
    searching: false,
    onQueryChange: fn(),
    onModeChange: fn(),
    onGroupIdsChange: fn(),
    onSearch: fn(),
  },
  argTypes: {
    mode: { control: 'select', options: ['keyword', 'semantic', 'hybrid'] },
  },
  render: function Render(args) {
    const [query, setQuery] = useState(args.query);
    useEffect(() => setQuery(args.query), [args.query]);
    const [mode, setMode] = useState(args.mode);
    useEffect(() => setMode(args.mode), [args.mode]);
    const [groupIds, setGroupIds] = useState(args.groupIds);
    useEffect(() => setGroupIds(args.groupIds), [args.groupIds]);
    return (
      <SearchForm
        {...args}
        query={query}
        mode={mode}
        groupIds={groupIds}
        onQueryChange={(query) => {
          args.onQueryChange(query);
          setQuery(query);
        }}
        onModeChange={(mode) => {
          args.onModeChange(mode);
          setMode(mode);
        }}
        onGroupIdsChange={(groupIds) => {
          args.onGroupIdsChange(groupIds);
          setGroupIds(groupIds);
        }}
      />
    );
  },
} satisfies Meta<typeof SearchForm>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Keyword: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.type(canvas.getByRole('searchbox'), '風景');
    await expect(
      canvas.getByRole('combobox', { name: '検索方法' }),
    ).toBeVisible();
    await userEvent.selectOptions(
      canvas.getByRole('combobox', { name: '検索方法' }),
      'hybrid',
    );
    await userEvent.click(canvas.getByRole('button', { name: '対象グループ' }));
    await userEvent.click(canvas.getByRole('checkbox', { name: '旅行' }));
    await expect(args.onGroupIdsChange).toHaveBeenCalledWith([
      'default',
      'travel',
    ]);
    await userEvent.click(canvas.getByRole('checkbox', { name: 'all' }));
    await expect(args.onGroupIdsChange).toHaveBeenCalledWith(['all']);
    await userEvent.click(canvas.getByRole('checkbox', { name: '旅行' }));
    await expect(args.onGroupIdsChange).toHaveBeenLastCalledWith(['travel']);
    await userEvent.click(canvas.getByRole('button', { name: '検索' }));
    await expect(args.onQueryChange).toHaveBeenLastCalledWith('風景');
    await expect(args.onModeChange).toHaveBeenCalledWith('hybrid');
    await expect(args.onSearch).toHaveBeenCalledOnce();
  },
};
export const Semantic: Story = {
  args: { mode: 'semantic', query: '山の風景' },
};
export const Hybrid: Story = { args: { mode: 'hybrid', query: '旅行' } };
export const Searching: Story = { args: { searching: true, query: '旅行' } };
export const Mobile: Story = { globals: { viewport: { value: 'mobile' } } };
