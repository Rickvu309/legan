alter table factory_counters drop constraint factory_counters_kind_check;
alter table factory_counters add constraint factory_counters_kind_check
  check (kind in ('requirement', 'blueprint', 'workOrder', 'testCase', 'testRun', 'feedback', 'theme'));
