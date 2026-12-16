import test from 'ava'
import {
  LocalConnection,
  client_command,
  client_fields,
  connection_url
} from './connect_info'

const pg: LocalConnection = {
  engine: 'postgres',
  host: '127.0.0.1',
  port: 15432,
  name: 'a_6b22',
  user: 'a_6b22',
  password: 'p@ss/word',
  ca_file: '/home/u/.faable/db-ca/database_x.pem'
}

test('Postgres: verify-ca with the CA file, the password encoded', t => {
  t.is(
    connection_url(pg),
    'postgresql://a_6b22:p%40ss%2Fword@127.0.0.1:15432/a_6b22?sslmode=verify-ca&sslrootcert=%2Fhome%2Fu%2F.faable%2Fdb-ca%2Fdatabase_x.pem'
  )
})

test('psql never gets the password on the command line', t => {
  const cmd = client_command(pg)
  t.true(cmd.startsWith('psql "postgresql://a_6b22@127.0.0.1:15432/a_6b22?'))
  t.false(cmd.includes('p%40ss'))
})

test('MariaDB: mysql URL and command with VERIFY_CA', t => {
  const m: LocalConnection = { ...pg, engine: 'mariadb', port: 13306 }
  t.regex(
    connection_url(m),
    /^mysql:\/\/a_6b22:p%40ss%2Fword@127\.0\.0\.1:13306\/a_6b22\?ssl-mode=VERIFY_CA&ssl-ca=/
  )
  t.is(
    client_command(m),
    'mysql -h 127.0.0.1 -P 13306 -u a_6b22 -p --ssl-mode=VERIFY_CA --ssl-ca=/home/u/.faable/db-ca/database_x.pem a_6b22'
  )
})

test('Redis: user default, database 0, no TLS fields', t => {
  const r: LocalConnection = {
    ...pg,
    engine: 'redis',
    port: 16379,
    name: null,
    user: 'default',
    ca_file: null
  }
  t.is(connection_url(r), 'redis://default:p%40ss%2Fword@127.0.0.1:16379/0')
  t.false(client_command(r).includes('p@ss'))
  t.deepEqual(
    client_fields(r).map(([k]) => k),
    ['Host', 'Port', 'User', 'Password']
  )
})

test('desktop client fields carry the CA for SQL', t => {
  t.deepEqual(
    client_fields(pg).map(([k]) => k),
    ['Host', 'Port', 'Database', 'User', 'Password', 'SSL']
  )
})
