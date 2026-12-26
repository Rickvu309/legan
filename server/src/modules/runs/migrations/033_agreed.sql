alter table runs_runs add column agreed text constraint runs_runs_agreed check (agreed in ('own', 'held', 'asked'));
alter table runs_runs add column agreed_from text;
