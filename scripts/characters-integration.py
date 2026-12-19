#!/usr/bin/env python3
"""Verify character counts, graph co-occurrence, exact filtering and ACL using synthetic rows."""
import itertools
import uuid
import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote
from client import Client, sql, check

alice, bob = Client('alice'), Client('bob')
aid = str(uuid.UUID(alice.me['principal_id']))
bid = str(uuid.UUID(bob.me['principal_id']))
prefix = 'character-browser-' + uuid.uuid4().hex
ids = [str(uuid.uuid4()) for _ in range(8)]
blob, job, lease = [str(uuid.uuid4()) for _ in range(3)]
state_revision = itertools.count(1)

def apply_ready():
    internal('/internal/blobs/' + blob + '/processing-state', {'revision': next(state_revision), 'status': 'ready'})

def internal(path, body, expected=204, job_lease=None):
    # Service credentials stay inside the container and never enter command output.
    program = '''import json,os,sys,urllib.request,urllib.error
item=json.load(sys.stdin)
headers={'Content-Type':'application/json','X-Service-Token':os.environ['INTERNAL_TOKEN'],
         'X-Job-ID':item['job'],'X-Job-Lease':item['lease']}
try:
 response=urllib.request.urlopen(urllib.request.Request('http://catalog:8080'+item['path'],data=json.dumps(item['body']).encode(),headers=headers,method='POST'))
 status=response.status
except urllib.error.HTTPError as e: status=e.code
assert status==item['expected'], 'unexpected internal API status: '+str(status)
'''
    subprocess.run(['docker','compose','exec','-T','runtime','python','-c',program],
                   input=json.dumps({'path':path,'body':body,'expected':expected,'job':job,'lease':job_lease or lease}).encode(),check=True,capture_output=True)

a, b, hidden = prefix + '-a', prefix + '-b', prefix + '-hidden'
try:
    sql(f"""INSERT INTO catalog.assets(id,owner_id,filename,mime_type,tags,created_at) VALUES
        ('{ids[0]}','{aid}','{prefix}-1','image/png',ARRAY['{a}','{a}','{b}'],now()-interval '4 minutes'),
        ('{ids[1]}','{aid}','{prefix}-2','image/png',ARRAY['{a}'],now()-interval '3 minutes'),
        ('{ids[2]}','{bid}','{prefix}-3','image/png',ARRAY['{a}','{b}'],now()-interval '2 minutes'),
        ('{ids[3]}','{bid}','{prefix}-4','image/png',ARRAY['{a}','{hidden}'],now()-interval '1 minute'),
        ('{ids[4]}','{aid}','{prefix}-5','image/png',ARRAY['{hidden}'],now());
        UPDATE catalog.assets SET deleted_at=now() WHERE id='{ids[4]}';
        INSERT INTO catalog.grants(asset_id,principal_id,permission)
        VALUES ('{ids[2]}','{aid}','read');""")
    sql(f"""INSERT INTO catalog.asset_characters(asset_id,name,position)
      SELECT id,name,n FROM catalog.assets CROSS JOIN LATERAL unnest(tags) WITH ORDINALITY c(name,n)
      WHERE id IN ({','.join("'" + x + "'" for x in ids)}) ON CONFLICT DO NOTHING;""")
    result = alice.call('GET', '/api/v1/characters?q=' + prefix)[2]
    assert result['total'] == 2
    # A single-character image wins over newer group images. The fallback for b
    # uses the newest image because no single-character b image exists.
    assert result['characters'] == [
        {'name': a, 'asset_count': 3, 'icon_asset_id': ids[1]},
        {'name': b, 'asset_count': 2, 'icon_asset_id': ids[2]},
    ]
    assert result['links'] == [{'source': a, 'target': b, 'asset_count': 2}]
    bob_result = bob.call('GET', '/api/v1/characters?q=' + prefix)[2]
    assert bob_result['total'] == 3
    bob_a = next(item for item in bob_result['characters'] if item['name'] == a)
    # Alice's stored icon is private; Bob receives the newest image he can read.
    assert bob_a['icon_asset_id'] == ids[3]
    assert alice.call('GET', '/api/v1/characters?q=' + prefix.upper())[2] == result
    assert alice.call('GET', '/api/v1/characters?q=' + hidden)[2] == {'characters': [], 'links': [], 'total': 0}
    icon = alice.call('GET', '/api/v1/characters/icon?name=' + quote(a))[2]
    assert icon == {'icon_asset_id': ids[1]}
    assert bob.call('GET', '/api/v1/characters/icon?name=' + quote(a))[2] == {'icon_asset_id': ids[3]}
    assert alice.call('GET', '/api/v1/characters/icon?name=' + quote(prefix + '-missing'))[2] == {}
    alice.call('GET', '/api/v1/characters/icon', expected=400)
    alice.call('GET', '/api/v1/characters/icon?name=', expected=400)
    Client().call('GET', '/api/v1/characters/icon?name=' + quote(a), expected=401)
    assert sql(f"SELECT asset_id::text FROM catalog.character_icons WHERE name='{a}'") == ids[1]
    result = alice.call('GET', '/api/v1/assets?character=' + quote(a) + '&limit=2')[2]
    assert result['total'] == 3 and len(result['assets']) == 2
    assert alice.call('GET', '/api/v1/assets?character=' + quote(a) + '&offset=2')[2]['total'] == 3
    assert alice.call('GET', '/api/v1/assets?character=' + prefix)[2]['total'] == 0
    assert alice.call('GET', '/api/v1/assets?q=' + quote(prefix) + '&has_character=true')[2]['total'] == 3
    assert alice.call('GET', '/api/v1/assets?q=' + quote(prefix) + '&has_character=false')[2]['total'] == 0
    alice.call('GET', '/api/v1/assets?has_character=invalid', expected=400)
    alice.call('PATCH', '/api/v1/assets/' + ids[1], {'characters': [b]})
    assert alice.call('GET', '/api/v1/assets/' + ids[1])[2]['tags'] == [a]
    alice.call('PATCH', '/api/v1/assets/' + ids[2], {'characters': [hidden]}, expected=404)
    alice.call('PATCH', '/api/v1/assets/' + ids[1], {'characters': [' ']}, expected=400)
    assert alice.call('GET', '/api/v1/assets?q=' + quote(b))[2]['total'] >= 3
    counts = alice.call('GET', '/api/v1/characters?q=' + prefix)[2]['characters']
    # a's stored icon no longer carries a, so it is re-selected. b keeps its
    # stored icon even though ids[1] has become a single-character b image.
    assert counts == [
        {'name': b, 'asset_count': 3, 'icon_asset_id': ids[2]},
        {'name': a, 'asset_count': 2, 'icon_asset_id': ids[2]},
    ]
    assert sql(f"SELECT asset_id::text FROM catalog.character_icons WHERE name='{a}'") == ids[2]
    alice.call('DELETE', '/api/v1/assets/' + ids[0], expected=204)
    assert alice.call('GET', '/api/v1/characters?q=' + prefix)[2]['links'][0]['asset_count'] == 1
    # Exercise result and graph caps without uploads or media processing.
    sql(f"DELETE FROM catalog.asset_characters WHERE asset_id='{ids[1]}'; INSERT INTO catalog.asset_characters SELECT '{ids[1]}','{prefix}-many-' || i,i FROM generate_series(1,210) i;")
    result = alice.call('GET', '/api/v1/characters?q=' + prefix + '-many-')[2]
    assert result['total'] == 210 and len(result['characters']) == 200
    assert len(result['links']) == 60 * 59 // 2
    graph_names = {tag['name'] for tag in result['characters'][:60]}
    assert all(link['source'] in graph_names and link['target'] in graph_names for link in result['links'])
    Client().call('GET', '/api/v1/characters', expected=401)
    check('character independence, counts, duplicate labels, graph edges, read grants, private/deleted exclusion, exact character pagination, representative images, ACL fallback, edits and caps')
    # Exercise the real authorized inference-result API with a synthetic prediction.
    # Positive character fixtures are deterministic; real model inference is tested separately.
    sql(f"""INSERT INTO catalog.assets(id,owner_id,filename,mime_type,tags) VALUES
      ('{ids[5]}','{aid}','{prefix}-inference','image/png',ARRAY['manual-tag']),
      ('{ids[6]}','{bid}','{prefix}-full','image/png',ARRAY[]::text[]);
      INSERT INTO catalog.asset_originals(asset_id,blob_id) VALUES ('{ids[5]}','{blob}'),('{ids[6]}','{blob}');
      INSERT INTO media.processing_jobs(id,event_id,source_blob_id,job_type,status,lease_token,locked_until)
      VALUES ('{job}',gen_random_uuid(),'{blob}','tags.generate','running','{lease}',now()+interval '1 hour');""")
    alice.call('PATCH', '/api/v1/assets/' + ids[5], {'characters': ['manual-character','user-only-character']})
    full = ['manual-' + str(i) for i in range(512)]
    bob.call('PATCH', '/api/v1/assets/' + ids[6], {'characters': full})
    prediction = {'tags': ['auto-tag'], 'characters': ['auto-character','manual-character'],
                  'model_id': 'cella110n/cl_tagger_v2',
                  'model_revision': 'b57909b8e9c63f71e208a26473e7aabdf45ed6b6'}
    internal('/internal/blobs/' + blob + '/tags', prediction, expected=403, job_lease=str(uuid.uuid4()))
    assert sql(f"SELECT count(*) FROM catalog.character_results WHERE blob_id='{blob}'") == '0'
    internal('/internal/blobs/' + blob + '/tags', prediction)
    assert set(alice.call('GET', '/api/v1/assets/' + ids[5])[2]['characters']) == {'manual-character','user-only-character','auto-character'}
    assert set(bob.call('GET', '/api/v1/assets/' + ids[6])[2]['characters']) == set(full)
    bob.call('PATCH', '/api/v1/assets/' + ids[6], {'characters': full + ['overflow']}, expected=400)
    alice.call('PATCH', '/api/v1/assets/' + ids[5], {'characters': []})
    internal('/internal/blobs/' + blob + '/tags', prediction)
    assert alice.call('GET', '/api/v1/assets/' + ids[5])[2]['characters'] == []
    sql(f"""INSERT INTO catalog.assets(id,owner_id,filename,mime_type) VALUES ('{ids[7]}','{bid}','{prefix}-duplicate','image/png');
      INSERT INTO catalog.asset_originals(asset_id,blob_id) VALUES ('{ids[7]}','{blob}');""")
    apply_ready()
    duplicate_characters = json.loads(sql(f"SELECT array_to_json(array_agg(name ORDER BY name)) FROM catalog.asset_characters WHERE asset_id='{ids[7]}'"))
    assert set(duplicate_characters) == set(prediction['characters'])
    assert set(prediction['characters']).issubset(set(bob.call('GET', '/api/v1/assets/' + ids[7])[2]['characters']))
    assert alice.call('GET', '/api/v1/assets/' + ids[5])[2]['characters'] == []
    visible = set(bob.call('GET', '/api/v1/assets/' + ids[6])[2]['characters'])
    assert set(full).issubset(visible)
    assert set(prediction['characters']).issubset(set(duplicate_characters))
    assert sql(f"SELECT count(*) FROM catalog.character_results WHERE blob_id='{blob}'") == '1'
    # Manual edits and inference serialize on the Asset row, including the cap.
    with ThreadPoolExecutor(max_workers=2) as pool:
        for _ in range(4):
            alice.call('PATCH', '/api/v1/assets/' + ids[5], {'characters': []})
            sql(f"UPDATE catalog.assets SET characters_tagged=false WHERE id='{ids[5]}';")
            edit = pool.submit(alice.call, 'PATCH', '/api/v1/assets/' + ids[5], {'characters': full})
            apply = pool.submit(apply_ready)
            edit.result()
            apply.result()
            assert set(alice.call('GET', '/api/v1/assets/' + ids[5])[2]['characters']) == set(full)
    check('authorized inference persistence, separate cache, manual preservation, 512 limit, retry deletion, duplicate reuse and concurrent edits')

finally:
    quoted_ids = ','.join("'" + value + "'" for value in ids)
    sql(f"DELETE FROM media.processing_jobs WHERE id='{job}'; DELETE FROM catalog.tag_results WHERE blob_id='{blob}'; DELETE FROM catalog.character_results WHERE blob_id='{blob}'; DELETE FROM catalog.asset_originals WHERE asset_id IN ({quoted_ids}); DELETE FROM catalog.grants WHERE asset_id IN ({quoted_ids}); DELETE FROM catalog.assets WHERE id IN ({quoted_ids});")
