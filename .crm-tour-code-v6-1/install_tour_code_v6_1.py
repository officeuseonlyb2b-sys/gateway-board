#!/usr/bin/env python3
"""Install only the v6 tour-code allocator on previously identified CRM REST database."""
import sys
import subprocess
from pathlib import Path
from apply_remote_v2 import locate_database, verify, sql, sql_lit, choose_execution_role, backup, fail

SIGNATURE='public.create_destination_tour_with_generated_code_v6(text,text,text)'
VERSION_MARKER='CRM_TOUR_CODE_ALLOCATOR_V6_1'
TABLES=['destination_tour_auto_code_counters_v6','destination_tour_auto_code_ledger_v6']


def main():
    if sys.argv[1:] != ['--approve-shared-crm']:
        fail('Explicit --approve-shared-crm approval required')
    db, name = locate_database()
    if (db,name) != ('enchanting-crm-staging-db','crm_migration_test'):
        fail('REST-connected database identity changed. No installation')
    missing=verify(db,name)
    if missing:
        fail('Previously verified CRM Delete safety migrations missing; stop before Tour Code activation')
    func=sql(db,name,'SELECT to_regprocedure('+sql_lit(SIGNATURE)+') IS NOT NULL;')=='t'
    comment=sql(db,name,'SELECT coalesce(obj_description(to_regprocedure('+sql_lit(SIGNATURE)+'),\'pg_proc\'),\'\');') if func else ''
    found=[sql(db,name,'SELECT to_regclass('+sql_lit('public.'+t)+') IS NOT NULL;')=='t' for t in TABLES]
    if func:
        if VERSION_MARKER not in comment or not all(found):
            fail('Different or partially-installed Tour Code allocator exists. No overwrite; inspect existing function')
        print('PASS: v6 Tour Code allocator already installed; reusing verified function')
        return
    if any(found):
        fail('v6 allocator tables exist but RPC missing. Refuse partial migration')
    if sql(db,name,"SELECT to_regclass('public.destination_tours') IS NOT NULL;")!='t':
        fail('Destination Tour table missing')
    # Confirm the installer can transfer ownership to the current Tour table owner.
    tour_owner=sql(db,name,"SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='public.destination_tours'::regclass;")
    master_owner=sql(db,name,"SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='public.app_master_state'::regclass;")
    if tour_owner != master_owner:
        fail('Tour and shared master ownership differs; manual security review required')
    sql_path=Path(__file__).with_name('auto_tour_code_v6_1.sql')
    if not sql_path.is_file(): fail('Missing v6 migration source')
    ddl=sql_path.read_text(encoding='utf-8-sig')
    if VERSION_MARKER not in ddl or 'DELETE FROM public.' in ddl.upper() or 'TRUNCATE ' in ddl.upper():
        fail('v6 migration source is unexpected; stop')
    before_counts={t:sql(db,name,'SELECT count(*) FROM public.'+t+';')
                   for t in ['destination_cities','destination_tours']}
    before_rev=sql(db,name,"SELECT rev FROM public.app_master_state WHERE id='shared';")
    login,prefix,role=choose_execution_role(db,name)
    backup(db,name)
    print('INSTALL: v6 allocator only, no Tour or City created by installation')
    tx=prefix+"BEGIN;\nSET LOCAL lock_timeout='5s';\nSET LOCAL statement_timeout='120s';\n"+ddl+"\nCOMMIT;\n"
    p=subprocess.run(['docker','exec','-i',db,'psql','-X','-U',login,'-d',name,'-v','ON_ERROR_STOP=1'],
                     input=tx,text=True,capture_output=True)
    if p.returncode:
        fail('SQL migration rolled back: '+(p.stderr or p.stdout)[-2000:])
    if sql(db,name,'SELECT to_regprocedure('+sql_lit(SIGNATURE)+') IS NOT NULL;')!='t':
        fail('RPC not visible after migration')
    comment=sql(db,name,'SELECT coalesce(obj_description(to_regprocedure('+sql_lit(SIGNATURE)+'),\'pg_proc\'),\'\');')
    if VERSION_MARKER not in comment:
        fail('RPC signature verified but version marker absent')
    if sql(db,name,'SELECT has_function_privilege(\'authenticated\','+sql_lit(SIGNATURE)+',\'EXECUTE\');')!='t':
        fail('Authenticated EXECUTE grant missing')
    for t in TABLES:
        if sql(db,name,'SELECT to_regclass('+sql_lit('public.'+t)+') IS NOT NULL;')!='t':
            fail('Missing new table '+t)
    after_counts={t:sql(db,name,'SELECT count(*) FROM public.'+t+';') for t in before_counts}
    after_rev=sql(db,name,"SELECT rev FROM public.app_master_state WHERE id='shared';")
    if before_counts!=after_counts or before_rev!=after_rev:
        fail('Data changed concurrently during deployment. Recheck before frontend publish')
    sql(db,name,"SELECT pg_notify('pgrst','reload schema');")
    print('PASS: v6 allocator RPC installed, grants verified; no existing City or Tour altered')

if __name__ == '__main__':
    try: main()
    except Exception as e:
        print('FAIL:',str(e),file=sys.stderr)
        sys.exit(1)