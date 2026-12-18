/**
 * Checks the spreadsheet formula engine against Excel's answers.
 * Run from the desktop folder: node --experimental-strip-types scripts/formula-test.ts
 */

import {
  autoFormat,
  cellRef,
  computeAll,
  display,
  evaluate,
  FErr,
  formatValue,
  fromSerial,
  FUNCTIONS,
  literal,
  parseInput,
  refsIn,
  shiftFormula,
  toSerial,
} from '../src/renderer/src/lib/formula.ts';

/* A small sheet: people, departments, sales and dates, plus lists for lookups. */
const cells: Record<string, string> = {
  A1: 'Name', B1: 'Dept', C1: 'Sales', D1: 'Date',
  A2: 'Ann', B2: 'East', C2: '100', D2: '1/15/2026',
  A3: 'Bob', B3: 'West', C3: '250', D3: '2/20/2026',
  A4: 'Cara', B4: 'East', C4: '175', D4: '3/5/2026',
  A5: 'Dan', B5: 'North', C5: "'300",
  A6: 'Eve', B6: 'West', C6: '50',
  F1: '10', F2: '20', F3: '30', F4: '40', F5: '50',
  G1: 'A', G2: 'B', G3: 'C', G4: 'D', G5: 'E',
  H1: '50', H2: '40', H3: '30', H4: '20', H5: '10',
  I1: '-70000', I2: '12000', I3: '15000', I4: '18000', I5: '21000', I6: '26000',
  J1: '2', J2: '4', J3: '4', J4: '4', J5: '5', J6: '5', J7: '7', J8: '9',
  A10: '=ROW()', B10: '=COLUMN()', K10: '=K10+1', D10: '=SUM(C:C)',
};
const bounds = { rows: 20, cols: 12 };
const get = computeAll((r, c) => cells[cellRef(r, c)], bounds);
const calc = (f: string) => evaluate(f.replace(/^=/, ''), get, bounds);

let pass = 0;
let fail = 0;
const show = (v: unknown) => (v instanceof FErr ? v.code : JSON.stringify(v));
function eq(name: string, actual: unknown, expected: unknown, tol = 1e-9) {
  const a = actual instanceof FErr ? actual.code : actual;
  const ok =
    typeof a === 'number' && typeof expected === 'number' ? Math.abs(a - expected) <= tol * Math.max(1, Math.abs(expected)) : JSON.stringify(a) === JSON.stringify(expected);
  if (ok) pass++;
  else {
    fail++;
    console.log(`FAIL ${name}: got ${show(actual)}, expected ${show(expected)}`);
  }
}
/** Each case: formula, expected value (or error code), optional tolerance. */
function run(cases: [string, unknown, number?][]) {
  for (const [f, want, tol] of cases) eq(f, calc(f), want, tol);
}

/* Ranges and aggregates */
run([
  ['=SUM(C2:C6)', 575],
  ['=SUM(C:C)', 575],
  ['=COUNT(C2:C6)', 4],
  ['=COUNTA(C2:C6)', 5],
  ['=COUNTBLANK(A1:A7)', 1],
  ['=AVERAGE(C2:C6)', 143.75],
  ['=MIN(C2:C6)', 50],
  ['=MAX(C2:C6)', 250],
  ['=MEDIAN(C2:C6)', 137.5],
  ['="3"+1', 4],
  ['=C5+1', 301],
  ['=SUM("3",1)', 4],
  ['=PRODUCT(2,3,4)', 24],
  ['=A1:A3', '#VALUE!'],
  ['=1/0', '#DIV/0!'],
  ['=FOO(1)', '#NAME?'],
  ['=SUM(', '#ERROR!'],
  ['=-2^2', 4],
  ['=10%', 0.1],
  ['="abc"="ABC"', true],
  ['="a"&1.5', 'a1.5'],
  ['=A7=0', true],
  ['=A7=""', true],
  ['=IF(SUM(C2:C6)>500,"hi","lo")', 'hi'],
  ['=IF(A1,,5)', '#VALUE!'],
  ['=IF(FALSE,,5)', 5],
]);

/* Lookups */
run([
  ['=VLOOKUP("bob",A2:C6,3,FALSE)', 250],
  ['=VLOOKUP("Zed",A2:C6,3,FALSE)', '#N/A'],
  ['=VLOOKUP(35,F1:G5,2)', 'C'],
  ['=VLOOKUP(5,F1:G5,2,TRUE)', '#N/A'],
  ['=VLOOKUP("Ann",A2:C6,4,0)', '#REF!'],
  ['=VLOOKUP("C*",A2:C6,2,FALSE)', 'East'],
  ['=VLOOKUP("Bob",A:C,3,FALSE)', 250],
  ['=HLOOKUP("Sales",A1:D6,3,FALSE)', 250],
  ['=XLOOKUP("Cara",A2:A6,C2:C6)', 175],
  ['=XLOOKUP("Zed",A2:A6,C2:C6,"none")', 'none'],
  ['=XLOOKUP("Zed",A2:A6,C2:C6)', '#N/A'],
  ['=XLOOKUP(33,F1:F5,G1:G5,,-1)', 'C'],
  ['=XLOOKUP(33,F1:F5,G1:G5,,1)', 'D'],
  ['=XLOOKUP("e*",A2:A6,B2:B6,,2)', 'West'],
  ['=INDEX(A2:C6,2,3)', 250],
  ['=INDEX(F1:F5,4)', 40],
  ['=INDEX(A1:D1,3)', 'Sales'],
  ['=INDEX(A2:C6,9,1)', '#REF!'],
  ['=MATCH("Eve",A2:A6,0)', 5],
  ['=MATCH(35,F1:F5,1)', 3],
  ['=MATCH(35,F1:F5)', 3],
  ['=MATCH(35,H1:H5,-1)', 2],
  ['=MATCH("b*",A2:A6,0)', 2],
  ['=INDEX(C2:C6,MATCH("Cara",A2:A6,0))', 175],
  ['=CHOOSE(2,"a","b","c")', 'b'],
  ['=CHOOSE(4,"a","b","c")', '#VALUE!'],
  ['=ROW(C5)', 5],
  ['=COLUMN(C5)', 3],
  ['=ROWS(A1:D6)', 6],
  ['=COLUMNS(A1:D6)', 4],
  ['=ROW(INDEX(A2:A6,3))', 4],
]);
eq('ROW() in A10', get(9, 0), 10);
eq('COLUMN() in B10', get(9, 1), 2);
eq('circular K10', get(9, 10), '#CIRC!');
eq('SUM(C:C) in D10', get(9, 3), 575);

/* Conditional */
run([
  ['=SUMIF(B2:B6,"East",C2:C6)', 275],
  ['=SUMIF(C2:C6,">100")', 425],
  ['=SUMIF(B2:B6,"east",C2)', 275],
  ['=COUNTIF(B2:B6,"<>East")', 3],
  ['=COUNTIF(A2:A6,"*a*")', 3],
  ['=COUNTIF(A2:A6,"?an")', 1],
  ['=COUNTIF(C2:C6,250)', 1],
  ['=COUNTIF(B2:B6,"=west")', 2],
  ['=COUNTIF(A1:A7,"")', 1],
  ['=COUNTIF(D2:D6,">"&DATE(2026,2,1))', 2],
  ['=SUMIFS(C2:C6,B2:B6,"West",C2:C6,">100")', 250],
  ['=COUNTIFS(B2:B6,"East",C2:C6,">=150")', 1],
  ['=AVERAGEIF(B2:B6,"West",C2:C6)', 150],
  ['=AVERAGEIF(B2:B6,"South",C2:C6)', '#DIV/0!'],
  ['=AVERAGEIFS(C2:C6,B2:B6,"East")', 137.5],
  ['=MAXIFS(C2:C6,B2:B6,"East")', 175],
  ['=MINIFS(C2:C6,B2:B6,"East")', 100],
  ['=SUMPRODUCT(F1:F5,F1:F5)', 5500],
  ['=SUMPRODUCT((B2:B6="East")*C2:C6)', 275],
  ['=SUMPRODUCT(--(B2:B6="West"))', 2],
  ['=SUM(IF(B2:B6="East",C2:C6,0))', 275],
]);

/* Logic */
run([
  ['=IFS(C3>200,"big",TRUE,"small")', 'big'],
  ['=IFS(C2>200,"big")', '#N/A'],
  ['=SWITCH("b","a",1,"b",2,0)', 2],
  ['=SWITCH("z","a",1)', '#N/A'],
  ['=SWITCH("z","a",1,9)', 9],
  ['=XOR(TRUE,FALSE,TRUE)', false],
  ['=AND(TRUE,1)', true],
  ['=OR(FALSE,0)', false],
  ['=NOT(0)', true],
  ['=IFNA(NA(),"x")', 'x'],
  ['=IFNA(1/0,"x")', '#DIV/0!'],
  ['=IFERROR(1/0,"oops")', 'oops'],
  ['=IFERROR(5,"oops")', 5],
  ['=ISBLANK(A7)', true],
  ['=ISBLANK(A2)', false],
  ['=ISNUMBER(C5)', false],
  ['=ISTEXT(C5)', true],
  ['=ISERROR(1/0)', true],
  ['=ISNA(NA())', true],
  ['=ISEVEN(4)', true],
  ['=ISODD(3.7)', true],
]);

/* Maths and statistics */
run([
  ['=ROUND(2.5,0)', 3],
  ['=ROUND(-2.5,0)', -3],
  ['=ROUND(1.005,2)', 1.01],
  ['=ROUND(1234.5678,-2)', 1200],
  ['=ROUNDUP(3.141,2)', 3.15],
  ['=ROUNDDOWN(-3.149,2)', -3.14],
  ['=ROUNDUP(0.1+0.2,1)', 0.3],
  ['=INT(-3.5)', -4],
  ['=TRUNC(-3.5)', -3],
  ['=MOD(-3,2)', 1],
  ['=MOD(5,0)', '#DIV/0!'],
  ['=CEILING(4.3,0.5)', 4.5],
  ['=FLOOR(4.3,0.5)', 4],
  ['=CEILING(-2.5,-2)', -4],
  ['=CEILING(-2.5,2)', -2],
  ['=SIGN(-7)', -1],
  ['=EXP(1)', Math.E],
  ['=LN(EXP(2))', 2],
  ['=LOG(8,2)', 3],
  ['=LOG(100)', 2],
  ['=LOG10(1000)', 3],
  ['=LN(0)', '#NUM!'],
  ['=PI()', Math.PI],
  ['=SQRT(-1)', '#NUM!'],
  ['=SUMSQ(3,4)', 25],
  ['=LARGE(C2:C6,2)', 175],
  ['=SMALL(C2:C6,1)', 50],
  ['=LARGE(C2:C6,9)', '#NUM!'],
  ['=RANK(175,C2:C6)', 2],
  ['=RANK(175,C2:C6,1)', 3],
  ['=STDEV(J1:J8)', 2.138089935, 1e-9],
  ['=STDEV.P(J1:J8)', 2],
  ['=VAR(J1:J8)', 4.571428571, 1e-9],
  ['=VAR.P(J1:J8)', 4],
  ['=MODE(1,2,2,3)', 2],
  ['=MODE(1,2,2,1)', 1],
  ['=MODE(1,2,3)', '#N/A'],
]);
const rnd = calc('=RAND()');
eq('RAND in [0,1)', typeof rnd === 'number' && rnd >= 0 && rnd < 1, true);
const rb = calc('=RANDBETWEEN(1,6)');
eq('RANDBETWEEN whole 1-6', typeof rb === 'number' && Number.isInteger(rb) && rb >= 1 && rb <= 6, true);

/* Text */
run([
  ['=LEFT("Hello",2)', 'He'],
  ['=LEFT("Hello")', 'H'],
  ['=RIGHT("Hello",3)', 'llo'],
  ['=MID("Hello",2,3)', 'ell'],
  ['=LEN("Hello")', 5],
  ['=UPPER("abc")', 'ABC'],
  ['=FIND("l","Hello")', 3],
  ['=FIND("L","Hello")', '#VALUE!'],
  ['=SEARCH("L","Hello")', 3],
  ['=SEARCH("l*o","Hello")', 3],
  ['=SUBSTITUTE("a-b-c","-","+")', 'a+b+c'],
  ['=SUBSTITUTE("a-b-c","-","+",2)', 'a-b+c'],
  ['=REPLACE("abcdef",2,3,"X")', 'aXef'],
  ['=REPT("ab",3)', 'ababab'],
  ['=PROPER("hello wORLD")', 'Hello World'],
  ['=EXACT("a","A")', false],
  ['=VALUE("$1,200.50")', 1200.5],
  ['=VALUE("abc")', '#VALUE!'],
  ['=TEXTJOIN(", ",TRUE,A2:A4,"","Z")', 'Ann, Bob, Cara, Z'],
  ['=CONCAT(A2:A3,"!")', 'AnnBob!'],
  ['=CHAR(65)', 'A'],
  ['=CODE("A")', 65],
  ['=CLEAN("a"&CHAR(10)&"b")', 'ab'],
  ['=TRIM("  a   b  ")', 'a b'],
  ['=TEXT(1234.567,"#,##0.00")', '1,234.57'],
  ['=TEXT(1234.567,"#,##0")', '1,235'],
  ['=TEXT(5,"0")', '5'],
  ['=TEXT(5,"0.00")', '5.00'],
  ['=TEXT(-1234.5,"$#,##0.00")', '-$1,234.50'],
  ['=TEXT(0.256,"0.0%")', '25.6%'],
  ['=TEXT(0.25,"0%")', '25%'],
  ['=TEXT(46372,"yyyy-mm-dd")', '2026-12-16'],
  ['=TEXT(46372,"mm/dd/yyyy")', '12/16/2026'],
  ['=TEXT(46372,"mmm d, yyyy")', 'Dec 16, 2026'],
  ['=TEXT(46372,"dddd")', 'Wednesday'],
  ['=TEXT(0.75,"h:mm AM/PM")', '6:00 PM'],
  ['=TEXT(TIME(9,5,0),"hh:mm")', '09:05'],
  ['=TEXT("abc","0.00")', 'abc'],
]);

/* Dates */
run([
  ['=DATE(2026,12,16)', 46372],
  ['=DATE(2026,13,1)', 46388],
  ['=DATE(1900,1,1)', 1],
  ['=DATE(1900,2,28)', 59],
  ['=DATE(1900,3,1)', 61],
  ['=YEAR(46372)', 2026],
  ['=MONTH(46372)', 12],
  ['=DAY(46372)', 16],
  ['=YEAR("12/16/2026")', 2026],
  ['=WEEKDAY(46372)', 4],
  ['=WEEKDAY(46372,2)', 3],
  ['=WEEKNUM(DATE(2026,1,1))', 1],
  ['=WEEKNUM(46372)', 51],
  ['=ISOWEEKNUM(DATE(2026,12,16))', 51],
  ['=EDATE(DATE(2026,1,31),1)', calc('=DATE(2026,2,28)')],
  ['=EOMONTH(DATE(2026,2,10),0)', calc('=DATE(2026,2,28)')],
  ['=EOMONTH(DATE(2026,2,10),-1)', calc('=DATE(2026,1,31)')],
  ['=DAYS(DATE(2026,12,25),DATE(2026,12,16))', 9],
  ['=DATEDIF(DATE(2000,5,20),DATE(2026,12,16),"Y")', 26],
  ['=DATEDIF(DATE(2000,5,20),DATE(2026,12,16),"M")', 318],
  ['=DATEDIF(DATE(2026,12,1),DATE(2026,12,16),"D")', 15],
  ['=DATEDIF(DATE(2026,12,16),DATE(2026,12,1),"D")', '#NUM!'],
  ['=NETWORKDAYS(DATE(2026,12,14),DATE(2026,12,25))', 10],
  ['=NETWORKDAYS(DATE(2026,12,14),DATE(2026,12,25),DATE(2026,12,25))', 9],
  ['=WORKDAY(DATE(2026,12,18),1)', calc('=DATE(2026,12,21)')],
  ['=WORKDAY(DATE(2026,12,21),-1)', calc('=DATE(2026,12,18)')],
  ['=DATEVALUE("12/16/2026")', 46372],
  ['=DATEVALUE("hello")', '#VALUE!'],
  ['=TIME(15,30,0)', 15.5 / 24],
  ['=HOUR(TIME(15,30,0))', 15],
  ['=MINUTE(TIME(15,30,0))', 30],
  ['=SECOND(TIME(1,2,3))', 3],
  ['=TIMEVALUE("3:30 PM")', 15.5 / 24],
  ['=D3-D2', 36],
]);
const today = new Date();
eq('TODAY is a serial', calc('=TODAY()'), toSerial(new Date(today.getFullYear(), today.getMonth(), today.getDate())));
const now = calc('=NOW()');
eq('NOW is after TODAY', typeof now === 'number' && now >= (calc('=TODAY()') as number), true);
eq('toSerial 2026-12-16', toSerial(new Date(2026, 11, 16)), 46372);
eq('toSerial with time', toSerial(new Date(2026, 11, 16, 18, 0)), 46372.75);
const back = fromSerial(46372.75);
eq('fromSerial', [back.getFullYear(), back.getMonth(), back.getDate(), back.getHours(), back.getMinutes()], [2026, 11, 16, 18, 0]);

/* Finance (Excel's documented examples) */
run([
  ['=PMT(0.08/12,10,10000)', -1037.032089, 1e-9],
  ['=FV(0.06/12,10,-200,-500,1)', 2581.403374, 1e-9],
  ['=PV(0.08/12,12*20,500,,0)', -59777.14585, 1e-9],
  ['=NPV(0.1,-10000,3000,4200,6800)', 1188.443412, 1e-9],
  ['=IRR(I1:I6)', 0.086630948, 1e-7],
  ['=IRR(I1:I5)', -0.021244848, 1e-7],
  ['=RATE(48,-200,8000)', 0.007701472, 1e-7],
  ['=NPER(0.01,-100,1000)', 10.588644459, 1e-9],
]);

/* Typed entries */
const pi = (s: string) => JSON.parse(JSON.stringify(parseInput(s)));
eq('parse 1,200', pi('1,200'), { v: 1200, f: 'num', d: 0 });
eq('parse $1,200.50', pi('$1,200.50'), { v: 1200.5, f: 'cur', d: 2 });
eq('parse -$5', pi('-$5'), { v: -5, f: 'cur', d: 0 });
eq('parse ($5)', pi('($5)'), { v: -5, f: 'cur', d: 0 });
eq('parse 15%', pi('15%'), { v: 0.15, f: 'pct', d: 0 });
eq('parse 12/16/2026', pi('12/16/2026'), { v: 46372, f: 'date' });
eq('parse 2026-12-16', pi('2026-12-16'), { v: 46372, f: 'date' });
eq('parse Dec 16, 2026', pi('Dec 16, 2026'), { v: 46372, f: 'date' });
eq('parse 16 Dec 2026', pi('16 Dec 2026'), { v: 46372, f: 'date' });
eq('parse 3:30 PM', pi('3:30 PM'), { v: 15.5 / 24, f: 'time' });
eq('parse 15:30', pi('15:30'), { v: 15.5 / 24, f: 'time' });
eq('parse 12/16/2026 3:30 PM', pi('12/16/2026 3:30 PM'), { v: 46372 + 15.5 / 24, f: 'dt' });
eq('parse TRUE', pi('true'), { v: true });
eq('parse 42.5', pi('42.5'), { v: 42.5 });
eq('parse -7', pi('-7'), { v: -7 });
eq('parse text', pi('hello world'), { v: 'hello world' });
eq('parse 13/45/2026 stays text', pi('13/45/2026'), { v: '13/45/2026' });
eq('parse apostrophe', pi("'00123"), { v: '00123' });
eq('literal 1,200', literal('1,200'), 1200);
eq('literal date', literal('12/16/2026'), 46372);
eq('literal text', literal('Ann'), 'Ann');

/* Formatting */
const dateOpts: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'short', day: 'numeric' };
const dec16 = new Date(2026, 11, 16).toLocaleDateString(undefined, dateOpts);
eq('fmt num 2dp', formatValue(1234.5, 'num', 2), '1,234.50');
eq('fmt num whole', formatValue(1234, 'num'), '1,234');
eq('fmt num fraction', formatValue(1234.567, 'num'), '1,234.57');
eq('fmt cur negative', formatValue(-1234, 'cur'), '-$1,234.00');
eq('fmt cur 0dp', formatValue(5, 'cur', 0), '$5');
eq('fmt pct', formatValue(0.15, 'pct'), '15%');
eq('fmt pct 1dp', formatValue(0.1234, 'pct', 1), '12.3%');
eq('fmt time', formatValue(0.75, 'time'), '6:00 PM');
eq('fmt time midnight', formatValue(46372, 'time'), '12:00 AM');
eq('fmt date', formatValue(46372, 'date'), dec16);
eq('fmt dt', formatValue(46372.75, 'dt'), `${dec16} 6:00 PM`);
eq('fmt general', formatValue(5), display(5));
eq('fmt text', formatValue(5, 'text'), '5');
eq('fmt string under num', formatValue('abc', 'num'), 'abc');
eq('fmt null', formatValue(null, 'cur'), '');
eq('fmt error', formatValue(new FErr('#N/A'), 'num'), '#N/A');
eq('display unchanged', display(0.1 + 0.2), '0.3');

/* autoFormat */
eq('auto TODAY', autoFormat('=TODAY()'), 'date');
eq('auto NOW', autoFormat('=NOW()'), 'dt');
eq('auto TIME', autoFormat('=TIME(1,2,3)'), 'time');
eq('auto DATE+7', autoFormat('=DATE(2026,12,16)+7'), 'date');
eq('auto EOMONTH', autoFormat('=eomonth(A1,0)'), 'date');
eq('auto SUM', autoFormat('=SUM(A1:A3)'), undefined);
eq('auto YEAR(TODAY())', autoFormat('=YEAR(TODAY())'), undefined);
eq('auto DATE*2', autoFormat('=DATE(2026,1,1)*2'), undefined);
eq('auto plain', autoFormat('5'), undefined);

/* refsIn */
eq('refsIn', refsIn('=SUM(A1:B3)+C5*$D$2'), [
  { r0: 0, c0: 0, r1: 2, c1: 1 },
  { r0: 4, c0: 2, r1: 4, c1: 2 },
  { r0: 1, c0: 3, r1: 1, c1: 3 },
]);
eq('refsIn skips strings and names', refsIn('="A1"&B2&LOG10(4)'), [{ r0: 1, c0: 1, r1: 1, c1: 1 }]);
eq('refsIn whole column', refsIn('=SUM(B:C)')[0], { r0: 0, c0: 1, r1: 1048575, c1: 2 });
eq('refsIn reversed range', refsIn('=B3:A1'), [{ r0: 0, c0: 0, r1: 2, c1: 1 }]);
eq('refsIn plain text', refsIn('A1'), []);

/* Copying formulas */
eq('shift', shiftFormula('=A1+$B$2', 1, 1), '=B2+$B$2');
eq('shift whole column', shiftFormula('=SUM(A:A)+B1', 1, 1), '=SUM(B:B)+C2');
eq('shift whole row', shiftFormula('=SUM(1:1)', 2, 0), '=SUM(3:3)');
eq('shift keeps strings', shiftFormula('="A1"&A1', 1, 0), '="A1"&A2');

/* The function list */
const names = FUNCTIONS.map((f) => f.name);
eq('FUNCTIONS sorted', names.join(), [...names].sort().join());
eq('FUNCTIONS has VLOOKUP', names.includes('VLOOKUP') && names.includes('XLOOKUP') && names.includes('NETWORKDAYS'), true);
const missing = names.filter((n) => {
  const v = calc(`=${n}()`);
  return v instanceof FErr && v.code === '#NAME?';
});
eq('every listed function is registered', missing, []);
eq('every function has a description and category', FUNCTIONS.every((f) => f.desc && f.cat), true);

console.log(`\n${pass} passed, ${fail} failed (${pass + fail} assertions, ${FUNCTIONS.length} functions)`);
if (fail) process.exitCode = 1;
