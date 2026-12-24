alter table files_files add column outside boolean;

update files_files set outside = source = 'channel' where source in ('channel', 'upload');
