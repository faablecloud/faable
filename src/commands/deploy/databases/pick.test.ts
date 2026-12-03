import test from 'ava'
import { FaableDatabase } from '../../../api/FaableApi'
import { owns, pick_in_slot, slot_of, users_of, uses } from './pick'

const db = (over: Partial<FaableDatabase>): FaableDatabase => ({
  id: 'database_x',
  app_id: 'app_web',
  engine: 'postgres',
  state: 'ready',
  ...over
})

test('slot_of: redis is its own slot; anything else, the SQL one', t => {
  t.is(slot_of('redis'), 'redis')
  t.is(slot_of('postgres'), 'database')
  t.is(slot_of('mariadb'), 'database')
  t.is(slot_of(undefined), 'database')
})

test('pick_in_slot: an app with a Postgres and a Redis gives each by slot, never a retained one', t => {
  const pg = db({ id: 'database_pg' })
  const redis = db({ id: 'database_redis', engine: 'redis' })
  const old = db({ id: 'database_old', engine: 'redis', state: 'retained' })
  t.is(pick_in_slot([old, pg, redis], 'redis')?.id, 'database_redis')
  t.is(pick_in_slot([redis, pg], 'database')?.id, 'database_pg')
  t.is(pick_in_slot([pg, old], 'redis'), null)
})

test('users_of, owns, uses: the owner first, linked apps too, prefixes ignored', t => {
  const shared = db({ app_id: 'app_web', app_ids: ['app_web', 'app_worker'] })
  t.deepEqual(users_of(shared), ['app_web', 'app_worker'])
  t.deepEqual(users_of(db({})), ['app_web'], 'an api from before links')
  t.true(owns(shared, 'web'))
  t.false(owns(shared, 'app_worker'))
  t.true(uses(shared, 'worker'))
  t.false(uses(shared, 'app_other'))
})
