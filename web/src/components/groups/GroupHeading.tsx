import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';

export function GroupHeading({
  groupId,
  request,
}: {
  groupId?: string;
  request: (path: string) => Promise<unknown>;
}) {
  const api = useRef(request);
  api.current = request;
  const [name, setName] = useState(groupId ?? '');
  useEffect(() => {
    let active = true;
    void api
      .current('/api/v1/groups')
      .then((result) => {
        const group = (
          result as { groups: { group_id: string; name: string }[] }
        ).groups.find((item) => item.group_id === groupId);
        if (active) setName(group?.name ?? 'グループが見つかりません');
      })
      .catch(() => {
        if (active) setName('グループ');
      });
    return () => {
      active = false;
    };
  }, [groupId]);
  return (
    <div className="group-heading">
      <h1>{name}</h1>
      <Link to="/groups">グループ一覧</Link>
    </div>
  );
}
