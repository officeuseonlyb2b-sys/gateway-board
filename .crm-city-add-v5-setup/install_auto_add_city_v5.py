#!/usr/bin/env python3
"""Install ONLY a generic City re-add RPC; no City is changed by installing."""
import sys,subprocess
from pathlib import Path
from apply_remote_v2 import locate_database,verify,sql,sql_lit,choose_execution_role,backup,fail
SIG='public.reactivate_retired_destination_city_v5(text,text)'
AUDIT='public.destination_city_reactivation_audit'
REQUIRED='public.retire_destination_city_status_only_v4(text,text)'
FILE='auto_add_city_v5.sql'
def main():
    if sys.argv[1:]!=['--approve-shared-crm']:
        fail('Explicit --approve-shared-crm required')
    dbc,dbname=locate_database()
    if (dbc,dbname)!=('enchanting-crm-staging-db','crm_migration_test'):
        fail('CRM REST database identity changed. No installation')
    if verify(dbc,dbname): fail('Missing previously verified core RPCs')
    if sql(dbc,dbname,'SELECT to_regprocedure('+sql_lit(REQUIRED)+') IS NOT NULL;')!='t':
        fail('Previous v4 City status RPC missing')
    current=sql(dbc,dbname,'SELECT to_regprocedure('+sql_lit(SIG)+') IS NOT NULL;')=='t'
    if current:
        if sql(dbc,dbname,'SELECT to_regclass('+sql_lit(AUDIT)+') IS NOT NULL;')!='t':
            fail('v5 RPC exists without audit table; refuse')
        print('PASS: Generic v5 Add City RPC already installed (no changes)')
        return
    payload=Path(__file__).with_name(FILE)
    if not payload.is_file():fail('Migration SQL file missing')
    ddl=payload.read_text('utf-8-sig')
    if any(x in ddl.upper() for x in ('TRUNCATE TABLE','DELETE FROM PUBLIC.','DROP TABLE','ALTER TABLE PUBLIC.DESTINATION_TOURS DROP')):
        fail('Unsafe DDL in package')
    counts=[int(sql(dbc,dbname,'SELECT count(*) FROM public.'+t+';'))
       for t in ['destination_cities','destination_tours','destination_city_retirement_audit']]
    master=sql(dbc,dbname,"SELECT rev FROM public.app_master_state WHERE id='shared';")
    login,prefix,role=choose_execution_role(dbc,dbname)
    backup(dbc,dbname)
    text=prefix+'BEGIN;\nSET LOCAL lock_timeout=\'5s\';\nSET LOCAL statement_timeout=\'120s\';\n'+ddl+'\nCOMMIT;\n'
    p=subprocess.run(['docker','exec','-i',dbc,'psql','-X','-U',login,'-d',dbname,'-v','ON_ERROR_STOP=1'],
       input=text,text=True,capture_output=True)
    if p.returncode: fail('Migration ROLLED BACK: '+(p.stderr or '')[-2300:])
    if sql(dbc,dbname,'SELECT to_regprocedure('+sql_lit(SIG)+') IS NOT NULL;')!='t':
        fail('v5 RPC not found after installation')
    if sql(dbc,dbname,'SELECT has_function_privilege(\'authenticated\','+sql_lit(SIG)+',\'EXECUTE\');')!='t':
        fail('Authenticated role has no RPC execution permission')
    counts2=[int(sql(dbc,dbname,'SELECT count(*) FROM public.'+t+';'))
       for t in ['destination_cities','destination_tours','destination_city_retirement_audit']]
    master2=sql(dbc,dbname,"SELECT rev FROM public.app_master_state WHERE id='shared';")
    if counts!=counts2 or master!=master2:
        fail('CRM data changed while installing. STOP and inspect database')
    sql(dbc,dbname,"SELECT pg_notify('pgrst','reload schema');")
    print('PASS: Generic Add City reactivation installed with audit; existing City/Tour data unchanged')
if __name__=='__main__':
    try: main()
    except Exception as e:
        print('FAIL:',str(e),file=sys.stderr); sys.exit(1)