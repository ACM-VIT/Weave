import { SEARCH_GROUPS, type SearchGroup } from '@/models/search';
import { ExploreTabs } from './TabBar';

const tabs = SEARCH_GROUPS.map(group => ({
  ...group, shortLabel: group.id === 'repositories' ? 'Repos' : group.label,
}));

export default function SearchFilterTabs({ value, onChange }: { value: SearchGroup; onChange: (value: SearchGroup) => void }) {
  return <ExploreTabs tabs={tabs} value={value} onChange={onChange} />;
}
