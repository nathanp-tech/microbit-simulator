#!/usr/bin/env python3
"""API test: runs every endpoint against a running server (class server or Vercel-like test server).

    python3 tests/apitest.py http://localhost:8765 [teacher password]

Uses its own student ids (prefix "apitest-") and removes them at the end. Do not run it against the class data:
use MB_DATA_DIR (server.py) or tests/vercel_local.py.
"""
import json, os, sys, time, urllib.error, urllib.request

BASE = (sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8765').rstrip('/')
CODE = sys.argv[2] if len(sys.argv) > 2 else '123456'
fails = 0


CODES = {}  # class codes, read from the server below (one per class)


def call(method, path, body=None, teacher=False, code=None, klass=None, cls='Tech5ENe'):
    headers = {'Content-Type': 'application/json', 'Cf-Ray': 'apitest'}  # another computer, not the class server's own one
    if teacher:
        headers['X-Teacher-Code'] = code or CODE
    else:
        headers['X-Class-Code'] = CODES.get(cls, '') if klass is None else klass
    req = urllib.request.Request(BASE + path, data=json.dumps(body).encode() if body is not None else None, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status, json.loads(r.read() or b'null')
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b'null')


def check(ok, label, detail=''):
    global fails
    fails += 0 if ok else 1
    print(('OK   ' if ok else 'FAIL ') + label + (f'  [{detail}]' if not ok or detail else ''))


A, B = 'apitest-a%x' % int(time.time() * 1000), 'apitest-b%x' % int(time.time() * 1000)
work = lambda sid, name, cls, rev=0, **kw: {'type': 'mb-progress', 'studentId': sid, 'name': name, 'className': cls, 'adminRev': rev,
                                            'mode': 'guided', 'challenges': {'c1': {'status': 'open', 'program': {'p': 1}}}, 'free': {}, 'events': [], **kw}

s, r = call('GET', '/api/ping'); check(s == 200, 'ping')
s, info = call('GET', '/api/info')
TRUSTED = not info.get('needsCode')  # class server opened on its own computer: no password asked
s, tinfo = call('GET', '/api/info', teacher=True)
CODES = tinfo.get('classCodes') or {}
CLASS = CODES.get('Tech5ENe', '')


def denied(status, label):
    if not TRUSTED:
        check(status in (401, 403), label)


# class code: strangers get nothing (names, work, saving)
if CLASS and not TRUSTED:
    check(info.get('studentCodeRequired') and 'classCodes' not in info, 'class codes required, not revealed to students')
    check(len(set(CODES.values())) == len(CODES) >= 2, 'one different code per class', CODES)
    s, r = call('GET', '/api/join'); check(r.get('className') == 'Tech5ENe', 'the Tech5ENe code opens Tech5ENe', r)
    s, r = call('GET', '/api/roster'); check(list(r['roster']) == ['Tech5ENe'], 'with the Tech5ENe code, only the Tech5ENe list', list(r.get('roster', {})))
    s, r = call('POST', '/api/work', {'studentId': 'apitest-x1', 'name': 'x', 'className': 'Tech5ENd', 'type': 'mb-progress'}); check(s == 403, 'the Tech5ENe code cannot save in Tech5ENd')
    for path in ('/api/roster', '/api/work/find?name=a', '/api/classctl'):
        s, r = call('GET', path, klass=''); check(s == 401, 'no code: ' + path + ' refused')
    s, r = call('GET', '/api/roster', klass='wrong'); check(s == 401, 'wrong code refused')
    s, r = call('POST', '/api/work', {'studentId': 'apitest-zzzz', 'name': 'x'}, klass=''); check(s == 401, 'no code: saving refused')
    s, r = call('GET', '/api/join'); check(r.get('ok'), 'right code accepted')
    s, r = call('GET', '/api/settings', klass=''); check('studentCode' not in r, 'public settings do not show the code')


s, r = call('POST', '/api/work', work(A, 'Adriana', 'Tech5ENe')); check(s == 200 and r.get('rev') == 0 and r.get('savedRev') == 1, 'student saves', r)
s, r = call('POST', '/api/work', work(B, 'Adriana', 'Tech5ENd'), cls='Tech5ENd'); check(s == 200, 'second student with the same name, other class')
s, r = call('GET', '/api/work/find?name=adriana&className=Tech5ENe'); check([m['studentId'] for m in r['matches']] == [A], 'find by class + name', r)
s, r = call('GET', '/api/progress'); denied(s, 'dashboard needs the password')
s, r = call('GET', '/api/progress', teacher=True, code='wrong'); denied(s, 'wrong password refused')
s, r = call('GET', '/api/progress', teacher=True); check(s == 200 and {A, B} <= {x['studentId'] for x in r['students']}, 'dashboard lists students')
check('program' not in json.dumps([x for x in r['students'] if x['studentId'] == A]), 'snapshots carry no programs')

# 1. help
s, r = call('POST', '/api/help', {'studentId': A, 'on': True, 'name': 'Adriana', 'className': 'Tech5ENe', 'where': 'Challenge 3'}); check(s == 200, 'help request')
s, r = call('GET', '/api/help/queue?studentId=' + A + '&className=Tech5ENe'); check(s == 200 and any(q.get('me') and q.get('name') == 'Adriana' for q in r.get('queue', [])) and all('studentId' not in q for q in r['queue']), 'the student sees the help waiting list (no ids)', r)
s, r = call('GET', '/api/progress', teacher=True); check(any(h['studentId'] == A for h in r['help']), 'help request in the queue')
C = A + 'c'
time.sleep(0.05)
call('POST', '/api/help', {'studentId': C, 'on': True, 'name': 'Zoe', 'className': 'Tech5ENe'})
call('POST', '/api/help', {'studentId': A, 'on': True, 'name': 'Adriana', 'className': 'Tech5ENe'})  # asks again (page reloaded)
s, r = call('GET', '/api/help/queue?studentId=' + C + '&className=Tech5ENe'); check([q['name'] for q in r['queue']] == ['Adriana', 'Zoe'], 'asking again keeps the place: first come, first served', r['queue'])
call('POST', '/api/help', {'studentId': C, 'on': False})
s, r = call('POST', '/api/help', {'studentId': A, 'on': False, 'by': 'teacher'}, teacher=True); check(s == 200, 'teacher marks help done')
s, r = call('GET', '/api/student/' + A + '?className=Tech5ENe'); check(r.get('helpDone', 0) > 0, 'student sees help done', r)
s, r = call('GET', '/api/progress', teacher=True); check(not any(h['studentId'] == A for h in r['help']), 'queue emptied')

# 3. roster (the class lists in place are put back at the end)
s, r = call('GET', '/api/roster', teacher=True); saved_roster = r.get('roster') or {}
s, r = call('POST', '/api/roster', {'roster': {'4A': ['Frederik', ' Amiri '], '4C': ['Nina']}}); denied(s, 'roster change needs the password')
s, r = call('POST', '/api/roster', {'roster': {'4A': ['Frederik', ' Amiri '], '4C': ['Nina']}}, teacher=True); check(s == 200, 'roster saved')
s, r = call('GET', '/api/roster', teacher=True); check(r['roster'] == {'4A': ['Frederik', 'Amiri'], '4C': ['Nina']}, 'roster saved (cleaned)', r)

# 5. history
for i in range(30):
    call('POST', '/api/history', {'studentId': A, 'slot': 'c1', 'kind': 'run', 'program': {'v': i}})
s, r = call('GET', '/api/history/' + A + '/c1'); denied(s, 'history needs the password')
s, r = call('GET', '/api/history/' + A + '/c1', teacher=True); check(len(r['versions']) == 25 and r['versions'][-1]['program'] == {'v': 29}, 'history keeps the last 25 versions', len(r.get('versions', [])))

# 6. notes
s, r = call('POST', '/api/notes', {'studentId': A, 'action': 'add', 'slot': 'c1', 'blockId': 'blk1', 'text': 'Why 3 rotations?'}); denied(s, 'notes: student cannot add')
s, r = call('POST', '/api/notes', {'studentId': A, 'action': 'add', 'slot': 'c1', 'blockId': 'blk1', 'text': 'Why 3 rotations?'}, teacher=True); check(s == 200, 'teacher adds a note')
nid = r['notes'][-1]['id']
s, r = call('GET', '/api/student/' + A + '?className=Tech5ENe'); check(r['notesRev'] >= 1, 'student sees notesRev')
s, r = call('POST', '/api/notes', {'studentId': A, 'action': 'done', 'noteId': nid}); check(s == 200 and r['notes'][-1]['done'], 'student marks the note as read')
s, r = call('GET', '/api/notes/' + A); check(r['notes'][-1]['done'], 'note state saved')

# 7. class controls
s, r = call('POST', '/api/classctl', {'classes': ['Tech5ENe'], 'message': 'Look at the board', 'paused': True}, teacher=True); check(s == 200, 'message + pause')
s, r = call('GET', '/api/student/' + A + '?className=Tech5ENe'); c = r['classctl']; check(c.get('paused') and c['message']['text'] == 'Look at the board', 'student gets message + pause', c)
s, r = call('GET', '/api/student/' + B + '?className=Tech5ENd', cls='Tech5ENd'); check(not r['classctl'].get('paused'), 'other class not paused')
s, r = call('POST', '/api/classctl', {'classes': ['Tech5ENe'], 'paused': False, 'closed': True}, teacher=True)
s, r = call('GET', '/api/classctl'); check(r['classes']['Tech5ENe']['closed'] and not r['classes']['Tech5ENe']['paused'], 'welcome page sees the closed class', r)
call('POST', '/api/classctl', {'classes': ['Tech5ENe'], 'closed': False, 'message': ''}, teacher=True)

# 4. exam
s, r = call('POST', '/api/exam', {'action': 'start', 'className': 'Tech5ENe', 'challenges': ['c1', 'c2'], 'minutes': 20, 'hints': False, 'title': 'Test'}, teacher=True)
check(s == 200, 'exam started'); eid = r['exam']['id']
s, r = call('GET', '/api/student/' + A + '?className=Tech5ENe'); ex = r['classctl'].get('exam') or {}; check(ex.get('active') and ex.get('id') == eid, 'student sees the exam')
s, r = call('POST', '/api/exam/result', {'studentId': A, 'examId': eid, 'challengeId': 'c1', 'score': 60}); check(s == 403, 'result refused before the test password')
s, r = call('GET', '/api/info', teacher=True); TCODE = (r.get('testCodes') or {}).get('Tech5ENe'); check(bool(TCODE), 'teacher sees the test password', r.get('testCodes'))
s, r = call('POST', '/api/exam/join', {'testCode': 'nope', 'studentId': A}); check(s == 403, 'wrong test password refused')
s, r = call('POST', '/api/exam/join', {'testCode': TCODE, 'studentId': B}, cls='Tech5ENd'); check(s == 404, 'no test for another class')
s, r = call('POST', '/api/exam/join', {'testCode': TCODE}); check(s == 200 and r['exam']['id'] == eid, 'test password checked (no student yet)')
s, r = call('POST', '/api/exam/join', {'testCode': TCODE, 'studentId': A, 'name': 'Ana'}); check(s == 200, 'student joins the test')
s, r = call('POST', '/api/exam/result', {'studentId': A, 'examId': eid, 'challengeId': 'c1', 'score': 60, 'program': {'a': 1}}); check(s == 200 and 'best' not in r, 'exam result saved, no score sent back to the student', r)
s, r = call('POST', '/api/exam/result', {'studentId': A, 'examId': eid, 'challengeId': 'c1', 'score': 40, 'program': {'a': 2}}); check(s == 200 and 'best' not in r, 'second result: still no score for the student', r)
s, r = call('POST', '/api/exam/result', {'studentId': A, 'examId': eid, 'challengeId': 'c9', 'score': 100}); check(s == 404, 'challenge outside the exam refused')
call('POST', '/api/exam/result', {'studentId': A, 'examId': eid, 'challengeId': 'c2', 'score': 80, 'program': {'quiz': True, 'answers': [1]}})
s, r = call('POST', '/api/exam/result', {'studentId': A, 'examId': eid, 'challengeId': 'c2', 'score': 50, 'program': {'quiz': True, 'answers': [2]}}); s, r = call('GET', '/api/exam/results?examId=' + eid, teacher=True); check(r['results'][0]['challenges']['c2']['score'] == 50, 'quiz: the last answers count (not the best)', r['results'][0]['challenges']['c2'])
s, r = call('POST', '/api/exam/mark', {'examId': eid, 'studentId': A, 'key': 'c1', 'marks': 3}); check(s in (401, 403), 'a student cannot change marks')
s, r = call('POST', '/api/exam/mark', {'examId': eid, 'studentId': A, 'key': 'c2#1', 'marks': 1.5}, teacher=True); check(s == 200 and r['marks'] == {'c2#1': 1.5}, 'teacher changes a mark')
s, r = call('POST', '/api/exam/mark', {'examId': eid, 'studentId': A, 'key': 'c2#1', 'marks': None}, teacher=True); check(s == 200 and r['marks'] == {}, 'back to the automatic mark')
s, r = call('POST', '/api/exam/mark', {'examId': eid, 'studentId': A, 'key': 'c1', 'marks': 2.5}, teacher=True)
AI = {'examId': eid, 'studentId': A, 'challengeId': 'c1', 'max': 4, 'task': 't', 'code': 'x', 'solution': 'y', 'checks': 'z'}
s, r = call('POST', '/api/exam/ai', AI); check(s in (401, 403), 'a student cannot ask the AI marking')
s, r = call('POST', '/api/exam/ai', {**AI, 'challengeId': 'c9'}, teacher=True); check(s == 404, 'AI marking: a part outside the exam refused')
s, r = call('POST', '/api/exam/ai', {**AI, 'challengeId': 'c2', 'questions': [{'i': 99, 'q': 'x', 'answer': 'y'}]}, teacher=True); check(s == 400, 'AI quiz marking: a wrong question number refused', r)
if not os.environ.get('MB_AI_MOCK'):
    s, r = call('POST', '/api/exam/ai', AI, teacher=True); check(s == 503 and 'OPENAI_API_KEY' in r.get('error', ''), 'AI marking without a key: a clear message', r)
    s, r = call('GET', '/api/exam/ailog?examId=' + eid, teacher=True); check(s == 200 and r['key'] is False and r['log'] and not r['log'][0]['ok'] and 'OPENAI_API_KEY' in r['log'][0]['msg'], 'AI log: the error is saved, the missing key said', r)
s, r = call('GET', '/api/exam/ailog?examId=' + eid); check(s in (401, 403), 'a student cannot read the AI log')
s, r = call('POST', '/api/exam/mark', {'examId': eid, 'studentId': A, 'key': 'c1', 'marks': 'x'}, teacher=True); check(s == 400, 'bad mark refused')
s, r = call('POST', '/api/exam/finish', {'studentId': B, 'examId': eid}, cls='Tech5ENd'); check(s == 404, 'finish refused for another class')
s, r = call('POST', '/api/exam/finish', {'studentId': A, 'examId': eid, 'away': {'n': 2, 'ms': 15000}}); check(s == 200 and r.get('finishedAt'), 'student hands in the test')
s, r = call('POST', '/api/exam/result', {'studentId': A, 'examId': eid, 'challengeId': 'c1', 'score': 100}); check(s == 409, 'no more results after handing in')
s, r = call('POST', '/api/exam/join', {'testCode': TCODE, 'studentId': A}); check(s == 403 and r.get('finished'), 'cannot open the test again after handing in')
s, r = call('POST', '/api/exam', {'action': 'reopen', 'examId': eid, 'studentId': A}); check(s in (401, 403), 'a student cannot reopen their test')
s, r = call('POST', '/api/exam', {'action': 'reopen', 'examId': eid, 'studentId': A}, teacher=True); check(s == 200 and not r['result'].get('finishedAt') and r['result'].get('reopened'), 'teacher reopens the test of a student', r.get('result', {}).get('reopened'))
s, r = call('GET', '/api/student/' + A + '?className=Tech5ENe'); check((r.get('reopen') or {}).get('examId') == eid, 'the student\'s browser is told', r.get('reopen'))
s, r = call('POST', '/api/exam/join', {'testCode': TCODE, 'studentId': A, 'resume': True}); check(s == 200, 'reopened: back into the test without the password', r)
s, r = call('POST', '/api/exam/finish', {'studentId': A, 'examId': eid, 'away': {'n': 2, 'ms': 15000}}); check(s == 200, 'hands it in again')
s, r = call('GET', '/api/exam/results?examId=' + eid, teacher=True)
check(r['results'][0].get('finishedAt') and r['results'][0].get('away') == {'n': 2, 'ms': 15000}, 'results: hand-in time and leaving the page', r['results'][0].get('away'))
check(r['results'][0].get('marks') == {'c1': 2.5}, 'results keep the changed marks', r['results'][0].get('marks'))
res = r['results'][0]['challenges']['c1']; check(res['score'] == 60 and res['program'] == {'a': 1} and res['checks'] == 2, 'results: best score, its program, number of checks', res)
s, r = call('POST', '/api/exam', {'action': 'merge', 'examId': eid, 'studentId': A, 'fromExamId': eid, 'fromStudentId': B}); check(s in (401, 403), 'a student cannot merge results')
s, r = call('POST', '/api/exam', {'action': 'merge', 'examId': eid, 'studentId': A, 'fromExamId': eid, 'fromStudentId': A}, teacher=True); check(s == 400, 'a result cannot be merged into itself')
# 🏷 the teacher's colours and notes on students: teacher only
s, r = call('POST', '/api/flags', {'studentId': A, 'color': 'yellow', 'note': 'check dice'}); check(s in (401, 403), 'a student cannot colour a row')
s, r = call('GET', '/api/flags'); check(s in (401, 403), 'a student cannot read the teacher\'s notes')
s, r = call('POST', '/api/flags', {'studentId': A, 'color': 'pink'}, teacher=True); check(s == 400, 'unknown colour refused')
s, r = call('POST', '/api/flags', {'studentId': A, 'color': 'yellow', 'note': 'check dice'}, teacher=True); check(s == 200 and r['flag']['color'] == 'yellow', 'teacher colours a row with a note')
s, r = call('GET', '/api/flags', teacher=True); check(r['flags'].get(A, {}).get('note') == 'check dice', 'the colour and the note are kept', r)
s, r = call('POST', '/api/flags', {'studentId': A, 'color': '', 'note': ''}, teacher=True); s, r = call('GET', '/api/flags', teacher=True); check(A not in r['flags'], 'taken off')
s, r = call('POST', '/api/flags', {'key': 'name:Tech5ENa:georgi', 'color': 'red', 'note': 'test not done yet'}, teacher=True); check(s == 200, 'a student who never connected can be marked too (class + name)', r)
s, r = call('POST', '/api/flags', {'key': 'bad key!', 'color': 'red'}, teacher=True); check(s == 400, 'a wrong key refused')
# the teacher's comment of a part (it replaces the AI's suggestion), shown in the correction
s, r = call('POST', '/api/exam/comment', {'examId': eid, 'studentId': A, 'key': 'c1', 'text': 'Nice'}); check(s in (401, 403), 'a student cannot write a comment')
s, r = call('POST', '/api/exam/comment', {'examId': eid, 'studentId': A, 'key': 'c1', 'text': 'Good job: <b>B</b> next time'}, teacher=True); check(s == 200 and r['comments'].get('c1'), 'teacher writes a comment', r)
s, r = call('POST', '/api/exam/comment', {'examId': eid, 'studentId': A, 'key': 'c2#0', 'text': 'x'}, teacher=True)
s, r = call('POST', '/api/exam/comment', {'examId': eid, 'studentId': A, 'key': 'c2#0', 'text': None}, teacher=True); check(s == 200 and 'c2#0' not in r['comments'], 'a comment taken back')
# correction links: signed, opened by the teacher, no password
def corr(sid, key): return call('GET', f'/api/correction?e={eid}&s={sid}&k={key}', klass='')
s, r = call('GET', f'/api/correction?e={eid}&s={A}&preview=1', teacher=True); check(s == 200, 'the teacher previews a correction before sharing it', r)
s, r = call('POST', '/api/exam', {'action': 'share', 'examId': eid, 'grades': {A: 5}}); check(s in (401, 403), 'a student cannot share the corrections')
s, r = call('POST', '/api/exam', {'action': 'share', 'examId': eid, 'grades': {A: 5}}, teacher=True)
key = next((l['key'] for l in r.get('links', []) if l['studentId'] == A), '')
check(s == 200 and key and r['exam'].get('shared'), 'teacher shares the corrections: one link per student', r.get('links'))
s, r = corr(A, key); check(s == 200 and 'grade' not in r and r['result']['marks'] == {'c1': 2.5} and 'alts' not in json.dumps(r) and 'away' not in json.dumps(r), 'correction link: own marks (no grade out of 7), nothing else', r)
check(str(r['result'].get('comments', {}).get('c1', '')).startswith('Good job') and '"ai"' not in json.dumps(r) and 'teacherNote' not in json.dumps(r), 'correction: the teacher comment, nothing called AI, no note for the teacher', r['result'].get('comments'))
s, r = corr(A, key[:-1] + ('0' if key[-1] != '0' else '1')); check(s == 404, 'correction link with a wrong key refused')
s, r = call('GET', f'/api/correction?e={eid}&s={A}&preview=1', klass=''); check(s == 404, 'a preview without the teacher code is refused')
s, r = call('GET', f'/api/correction?e={eid}&s={A}&preview=1', teacher=True); check(s == 200 and r['result']['marks'] == {'c1': 2.5}, 'the teacher previews a correction', r)
s, r = corr(B, key); check(s == 404, 'the key of one student does not open another one')
s, r = call('GET', '/api/corrections/' + A); check(s == 200 and [c['examId'] for c in r['corrections']] == [eid] and r['corrections'][0]['key'] == key, 'the student finds their correction in the app', r)
s, r = call('GET', '/api/corrections/' + A, klass=''); check(s in (401, 403), 'not without the class code')
s, r = call('GET', '/api/corrections?className=Tech5ENe&name=Ana'); check(s == 200 and r['corrections'] and r['corrections'][0]['key'] == key, 'the welcome page finds the correction by class + name', r)
s, r = call('GET', '/api/corrections?className=Tech5ENe&name=Somebody'); check(s == 200 and not r['corrections'], 'nothing for another name')
s, r = call('GET', '/api/corrections?className=Tech5ENe&name=Ana', cls='Tech5ENd'); check(s == 200 and not r['corrections'], 'nothing with the code of another class')
s, r = call('GET', '/api/corrections/' + B, cls='Tech5ENd'); check(s == 200 and not r['corrections'], 'nothing for a student of another class')
s, r = call('POST', '/api/exam', {'action': 'share', 'examId': eid, 'on': False}, teacher=True); check(s == 200 and not r['exam'].get('shared'), 'teacher closes the corrections')
s, r = call('GET', '/api/corrections/' + A); check(s == 200 and not r['corrections'], 'closed: no more correction in the app')
s, r = corr(A, key); check(s == 403, 'closed: the link does not open any more')
# shared (with all the grades) and a curve while the test still runs, then stopped: the students' browsers get none of it
s, r = call('POST', '/api/exam', {'action': 'bounds', 'examId': eid, 'bounds': [5, 8, 10, 12, 14, 16]}); check(s in (401, 403), 'a student cannot change the grade boundaries')
s, r = call('POST', '/api/exam', {'action': 'bounds', 'examId': eid, 'bounds': [5, 8, 8, 12, 14, 16]}, teacher=True); check(s == 400, 'grade boundaries must go up')
s, r = call('POST', '/api/exam', {'action': 'bounds', 'examId': eid, 'bounds': [5, 8, 10, 12, 14, 16]}, teacher=True); check(s == 200 and r['exam']['bounds'] == [5, 8, 10, 12, 14, 16], 'teacher sets the grade boundaries', r)
call('POST', '/api/exam', {'action': 'share', 'examId': eid, 'grades': {A: 5}}, teacher=True)
s, r = call('POST', '/api/exam', {'action': 'stop', 'examId': eid}, teacher=True); check(s == 200 and r['exam']['stoppedAt'], 'exam stopped')
s, r = call('GET', '/api/student/' + A + '?className=Tech5ENe'); x = r['classctl'].get('exam') or {}
check(x and not any(k in x for k in ('shared', 'curve', 'grades', 'bounds')) and 'grades' not in json.dumps(r), 'students never get the grades, the shared corrections or the boundaries', x)
call('POST', '/api/exam', {'action': 'share', 'examId': eid, 'on': False}, teacher=True)
s, r = call('POST', '/api/exam/join', {'testCode': TCODE, 'studentId': B}); check(s == 404, 'test over: cannot open it any more')
# ▶ resumed for one student only (extra time, another day): their own time, no password, the others see nothing
s, r = call('POST', '/api/exam', {'action': 'resume', 'examId': eid, 'studentIds': [A], 'minutes': 20}); check(s in (401, 403), 'a student cannot resume a test')
s, r = call('POST', '/api/exam', {'action': 'resume', 'examId': eid, 'studentIds': [A], 'minutes': 20}, teacher=True); check(s == 200 and r['exam']['resumes'][A]['minutes'] == 20, 'teacher resumes the test for one student', r.get('exam', {}).get('resumes'))
s, r = call('GET', '/api/student/' + A + '?className=Tech5ENe'); x = r.get('resume') or {}
check(x.get('id') == eid and x.get('personal') and x['endsAt'] > time.time() + 1100 and 'resumes' not in json.dumps(r), 'the student gets the test with their own time (not the list of others)', x)
s, r = call('GET', '/api/student/' + B + '?className=Tech5ENd'); check(not r.get('resume'), 'another student gets nothing')
s, r = call('POST', '/api/exam/join', {'studentId': A, 'resume': True}); check(s == 200 and r['exam'].get('personal'), 'resumed: in without the password, the class test being over', r)
s, r = call('POST', '/api/exam/result', {'studentId': A, 'examId': eid, 'challengeId': 'c1', 'score': 70, 'program': {'a': 3}}); check(s == 200, 'resumed: their programs are accepted again', r)
s, r = call('POST', '/api/exam/result', {'studentId': B, 'examId': eid, 'challengeId': 'c1', 'score': 70}, cls='Tech5ENd'); check(s in (404, 409), 'not for the others', r)
s, r = call('POST', '/api/exam', {'action': 'resume-stop', 'examId': eid, 'studentIds': [A]}, teacher=True); check(s == 200, 'teacher ends their time')
s, r = call('GET', '/api/student/' + A + '?className=Tech5ENe'); check(not r.get('resume'), 'time over: nothing more for the student')
# ▶ Test for a student who never connected (no id yet): it starts when they open 📝 Test with their class + name
N = 'nnewstudent01'
s, r = call('POST', '/api/exam', {'action': 'resume', 'examId': eid, 'newNames': ['Zoé Nouvelle'], 'minutes': 15}, teacher=True)
check(s == 200 and r['exam']['resumes'].get('name:zoe nouvelle', {}).get('pending'), 'teacher starts the test for a student who never connected', r.get('exam', {}).get('resumes'))
s, r = call('POST', '/api/exam/join', {'studentId': N, 'resume': True, 'name': 'zoe  nouvelle'}); x = r.get('exam') or {}
check(s == 200 and x.get('personal') and 880 < x['endsAt'] - time.time() < 920, 'their own time starts when they open the test (no password)', r)
s, r = call('GET', '/api/exams', teacher=True); rs = [e for e in r['exams'] if e['id'] == eid][0]['resumes']
check(N in rs and 'name:zoe nouvelle' not in rs and rs[N]['name'] == 'Zoé Nouvelle', 'then they are known by their id, with the name of the class list', rs)
call('POST', '/api/exam', {'action': 'resume-stop', 'examId': eid, 'studentIds': [N]}, teacher=True)
call('POST', '/api/exam', {'action': 'resume', 'examId': eid, 'newNames': ['Other One'], 'minutes': 15}, teacher=True)
s, r = call('POST', '/api/exam', {'action': 'resume-stop', 'examId': eid, 'newNames': ['Other One']}, teacher=True); check(s == 200, 'teacher cancels it before they come')
s, r = call('POST', '/api/exam/join', {'studentId': 'm' + N[1:], 'resume': True, 'name': 'Other One'}); check(s == 404, 'cancelled: nothing opens', r)
s, r = call('GET', '/api/student/' + A + '?className=Tech5ENe'); check(r['classctl']['exam'] and not r['classctl']['exam']['active'], 'students see the end of the exam')
s, r = call('POST', '/api/exam', {'action': 'close', 'examId': eid}, teacher=True)
s, r = call('GET', '/api/student/' + A + '?className=Tech5ENe'); check(not r['classctl'].get('exam'), 'exam closed: back to normal')
s, r = call('GET', '/api/exams', teacher=True); check(any(e['id'] == eid for e in r['exams']), 'exam list')
call('POST', '/api/exam', {'action': 'delete', 'examId': eid}, teacher=True)

# validation, teacher edit, conflicts
s, r = call('POST', '/api/validate', {'studentId': A, 'challengeId': 'c2'}, teacher=True)
s, r = call('GET', '/api/student/' + A); check(r['validated'] == ['c2'], 'unlock next')
s, r = call('POST', '/api/admin', {'action': 'put-work', 'work': work(A, 'Adriana', 'Tech5ENe', saveRev=1)}, teacher=True); check(r.get('rev') == 1, 'teacher edits the work')
s, r = call('POST', '/api/work', work(A, 'Adriana', 'Tech5ENe', rev=0, saveRev=1)); check(s == 409, 'old version refused (409)')
s, w = call('GET', '/api/work/' + A); check(w.get('saveRev') == 2 and w.get('adminRev') == 1, 'the teacher\'s version is the newest one', w.get('saveRev'))
s, r = call('POST', '/api/work', work(A, 'Adriana', 'Tech5ENe', rev=1, saveRev=2)); check(s == 200 and r.get('savedRev') == 3, 'new version accepted', r)
s, r = call('POST', '/api/work', work(A, 'Adriana', 'Tech5ENe', rev=1, saveRev=2)); check(s == 409 and r.get('stale'), 'a stale copy (old tab, old file) cannot erase newer work (409)', r)

# 10. backups, 11. stats
s, r = call('POST', '/api/backup/now', {}, teacher=True); check(s == 200 and r.get('date'), 'backup now')
s, r = call('GET', '/api/backups', teacher=True); check(r['backups'] and r['backups'][0]['students'] >= 2, 'backup list', r)
s, r = call('GET', '/api/admin/backup?date=' + r['backups'][0]['date'], teacher=True); check(any(w['studentId'] == A for w in r['works']), 'download a daily backup')
s, r = call('GET', '/api/stats', teacher=True); check(s == 200 and 'monthTotal' in r, 'database stats', r)

# sync: one call, status only when the teacher changed something, presence
s, r = call('POST', '/api/sync', {'studentId': A, 'className': 'Tech5ENe', 'ver': None, 'live': {'status': 'editing'}})
check(s == 200 and r.get('changed') and 'rev' in r, 'first sync gets the status', r)
v1 = r.get('ver')
s, r = call('POST', '/api/sync', {'studentId': A, 'className': 'Tech5ENe', 'ver': v1, 'live': {'status': 'running'}})
check(s == 200 and not r.get('changed'), 'same version: nothing to read again')
s, r = call('GET', '/api/progress', teacher=True); me = [x for x in r['students'] if x['studentId'] == A][0]
check((me.get('live') or {}).get('status') == 'running', 'presence seen by the teacher', me.get('live'))
call('POST', '/api/validate', {'studentId': A, 'challengeId': 'c3'}, teacher=True)
s, r = call('POST', '/api/sync', {'studentId': A, 'className': 'Tech5ENe', 'ver': v1}); check(r.get('changed') and 'c3' in r.get('validated', []), 'teacher action: new version, status sent', r)
s, r = call('POST', '/api/sync', {'studentId': A, 'className': 'Tech5ENe', 'ver': r.get('ver'), 'work': work(A, 'Adriana', 'Tech5ENe', rev=1, saveRev=3), 'live': {'status': 'editing'}}); check(s == 200 and r.get('savedAt') and r.get('savedRev') == 4, 'sync saves the work', r)
if not TRUSTED:
    s, r = call('POST', '/api/sync', {'studentId': A, 'className': 'Tech5ENd', 'ver': None, 'work': work(A, 'Adriana', 'Tech5ENd', rev=1)}); check(s == 403, 'sync: the Tech5ENe code cannot save in Tech5ENd')

# delete
s, r = call('POST', '/api/admin', {'action': 'delete', 'studentIds': [A, B]}, teacher=True); check(s == 200, 'delete the test students')
s, r = call('POST', '/api/work', work(A, 'Adriana', 'Tech5ENe', rev=5)); check(s == 410, 'deleted student cannot come back (410)')
s, r = call('GET', '/api/history/' + A + '/c1', teacher=True); check(r['versions'] == [], 'history deleted with the student')

# empty the database (only on a test server: it deletes everything but the class lists and settings)
if '--wipe' in sys.argv:
    C = 'apitest-c%x' % int(time.time() * 1000)
    old = work(C, 'Frederik', 'Tech5ENe'); old['createdAt'] = '2020-01-01T00:00:00.000Z'
    call('POST', '/api/work', old)
    s, r = call('GET', '/api/roster', teacher=True); before = r['roster']
    s, r = call('POST', '/api/admin', {'action': 'wipe'}, teacher=True); check(s == 200 and r['deleted'] > 0, 'database emptied', r)
    s, r = call('GET', '/api/progress', teacher=True); check(r['students'] == [], 'no student left')
    s, r = call('GET', '/api/roster', teacher=True); check(r['roster'] == before, 'class lists kept')
    s, t2 = call('GET', '/api/info', teacher=True); check(t2.get('classCodes', {}).get('Tech5ENe') == CODES.get('Tech5ENe'), 'class codes kept')
    s, r = call('POST', '/api/work', old); check(s == 410, 'a browser with old work is sent back to the welcome page (410)')
    D = 'apitest-d%x' % int(time.time() * 1000)
    late = work(D, 'Frederik', 'Tech5ENe'); late['createdAt'] = time.strftime('%Y-%m-%dT%H:%M:%S', time.gmtime(time.time() - 600)) + '.000Z'  # clock 10 min late
    s, r = call('POST', '/api/work', late); check(s == 200, 'a new student after the wipe is accepted even with a late clock', r)
    call('POST', '/api/admin', {'action': 'delete', 'studentIds': [D]}, teacher=True)
call('POST', '/api/roster', {'roster': saved_roster}, teacher=True)

print(f'\n{"RESULT: ALL OK" if not fails else f"RESULT: {fails} FAILURE(S)"}')
sys.exit(1 if fails else 0)
