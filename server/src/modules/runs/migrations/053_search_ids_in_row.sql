alter table runs_search alter column account_id set storage plain, alter column person_id set storage plain, alter column session_id set storage plain, alter column run_id set storage plain, alter column kind set storage plain;
alter table runs_search alter column size type integer using size + 0;
