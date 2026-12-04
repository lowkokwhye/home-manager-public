import test from 'node:test';
import assert from 'node:assert/strict';
import {expandCalendar,syncCalendar,calendarAddress} from '../server/calendar.js';

test('single event exposes basic fields and correct UTC time',()=>{
 const events=expandCalendar(['BEGIN:VCALENDAR','VERSION:2.0','BEGIN:VEVENT','UID:single-1','DTSTART:20261021T010000Z','DTEND:20261021T020000Z','SUMMARY:School concert','DESCRIPTION:Should not be exposed','LOCATION:Private address','END:VEVENT','END:VCALENDAR'].join('\r\n'));
 assert.equal(events.length,1);
 assert.equal(events[0].title,'School concert');
 assert.equal(events[0].start_at,'2026-10-21 01:00:00');
 assert.equal(events[0].end_at,'2026-10-21 02:00:00');
 assert.equal(events[0].description,undefined);
 assert.equal(events[0].location,undefined);
});
test('recurring event respects excluded instance',()=>{
 const events=expandCalendar(['BEGIN:VCALENDAR','VERSION:2.0','BEGIN:VEVENT','UID:recurrence-1','DTSTART:20261020T010000Z','DTEND:20261020T020000Z','RRULE:FREQ=DAILY;COUNT=3','EXDATE:20261021T010000Z','SUMMARY:Daily activity','END:VEVENT','END:VCALENDAR'].join('\r\n'));
 assert.equal(events.length,2);
 assert.deepEqual(events.map(e=>e.start_at),['2026-10-20 01:00:00','2026-10-22 01:00:00']);
});

test('all-day event retains UTC boundaries and all-day flag',()=>{
 const events=expandCalendar(['BEGIN:VCALENDAR','VERSION:2.0','BEGIN:VEVENT','UID:all-day-1','DTSTART;VALUE=DATE:20261021','DTEND;VALUE=DATE:20261022','SUMMARY:Holiday','END:VEVENT','END:VCALENDAR'].join('\r\n'));
 assert.equal(events.length,1);
 assert.equal(events[0].all_day,1);
 assert.equal(events[0].start_at,'2026-10-21 00:00:00');
 assert.equal(events[0].end_at,'2026-10-22 00:00:00');
});
test('recurrence override replaces the scheduled instance',()=>{
 const events=expandCalendar(['BEGIN:VCALENDAR','VERSION:2.0','BEGIN:VEVENT','UID:override-1','DTSTART:20261020T010000Z','DTEND:20261020T020000Z','RRULE:FREQ=DAILY;COUNT=3','SUMMARY:Original','END:VEVENT','BEGIN:VEVENT','UID:override-1','RECURRENCE-ID:20261021T010000Z','DTSTART:20261021T030000Z','DTEND:20261021T040000Z','SUMMARY:Moved','END:VEVENT','END:VCALENDAR'].join('\r\n'));
 assert.equal(events.length,3);
 assert.equal(events.find(e=>e.start_at==='2026-10-21 03:00:00')?.title,'Moved');
 assert.equal(events.some(e=>e.start_at==='2026-10-21 01:00:00'),false);
});
test('cancelled recurrence instance is omitted',()=>{
 const events=expandCalendar(['BEGIN:VCALENDAR','VERSION:2.0','BEGIN:VEVENT','UID:cancel-1','DTSTART:20261020T010000Z','DTEND:20261020T020000Z','RRULE:FREQ=DAILY;COUNT=3','SUMMARY:Daily','END:VEVENT','BEGIN:VEVENT','UID:cancel-1','RECURRENCE-ID:20261021T010000Z','DTSTART:20261021T010000Z','DTEND:20261021T020000Z','STATUS:CANCELLED','SUMMARY:Daily','END:VEVENT','END:VCALENDAR'].join('\r\n'));
 assert.equal(events.length,2);
});

test('failed calendar fetch retains last successful cached events',async()=>{
 const calls=[];
 const pool={
  execute:async(sql,args)=>{calls.push({sql,args});return [{affectedRows:1}]},
  getConnection:async()=>{throw Error('A failed fetch must not open a transaction')}
 };
 await assert.rejects(syncCalendar(pool,{id:87654321,enabled:1,public_ics_url:'https://example.com/private.ics'}),/Only Google Calendar public or secret iCal URLs/);
 assert.equal(calls.some(c=>c.sql.includes('DELETE FROM calendar_events')),false);
 assert.equal(calls.some(c=>c.sql.includes('last_error=')),true);
 assert.equal(calls.some(c=>c.sql.includes('last_success_at=')),false);
});

test('Singapore midnight boundary maps UTC instants to two local dates',()=>{
 const day=new Date();
 const iso=day.toISOString().slice(0,10).replaceAll('-','');
 const events=expandCalendar(['BEGIN:VCALENDAR','VERSION:2.0','BEGIN:VEVENT','UID:midnight-sg','DTSTART:'+iso+'T153000Z','DTEND:'+iso+'T173000Z','SUMMARY:Cross midnight','END:VEVENT','END:VCALENDAR'].join('\r\n'));
 assert.equal(events.length,1);
 const local=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Singapore',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const begin=local.format(new Date(events[0].start_at.replace(' ','T')+'Z'));
 const finish=local.format(new Date(events[0].end_at.replace(' ','T')+'Z'));
 assert.match(begin,/23:30/);
 assert.match(finish,/01:30/);
 assert.notEqual(begin.slice(0,10),finish.slice(0,10));
});

test('multi-day all-day ICS event retains exclusive end date',()=>{
 const events=expandCalendar(['BEGIN:VCALENDAR','VERSION:2.0','BEGIN:VEVENT','UID:holiday-multi','DTSTART;VALUE=DATE:20261021','DTEND;VALUE=DATE:20261024','SUMMARY:Three-day holiday','END:VEVENT','END:VCALENDAR'].join('\r\n'));
 assert.equal(events.length,1);
 assert.equal(events[0].all_day,1);
 assert.equal(events[0].start_at,'2026-10-21 00:00:00');
 assert.equal(events[0].end_at,'2026-10-24 00:00:00');
});

test('public and secret Google ICS URL validation',()=>{
 const root='https://calendar.google.com/calendar/ical/family%40group.calendar.google.com/';
 assert.equal(calendarAddress(root+'public/basic.ics'),root+'public/basic.ics');
 assert.equal(calendarAddress(root+'private-EXAMPLESECRET/basic.ics'),root+'private-EXAMPLESECRET/basic.ics');
 for(const url of [root+'private/basic.ics','http://calendar.google.com/calendar/ical/x/public/basic.ics','https://example.com/calendar/ical/x/private-abc/basic.ics','https://calendar.google.com.evil.test/calendar/ical/x/private-abc/basic.ics']){
  assert.throws(()=>calendarAddress(url),/Only Google Calendar public or secret/);
 }
});
