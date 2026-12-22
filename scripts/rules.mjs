import {slots,damage,interval,weapons} from '../game.js';
import {writeFileSync,readFileSync} from 'node:fs';
const and=(...p)=>'('+p.join(' && ')+')',or=(...p)=>'('+p.join(' || ')+')';
const v=(base,key)=>base+".child('"+key+"').val()",n=k=>v('newData',k),o=k=>v('data',k);
const a=n('actor'),b=n('target'),A=k=>v('data.child('+a+')',k),B=k=>v('data.child('+b+')',k),N=k=>v('newData.child('+a+')',k),T=k=>v('newData.child('+b+')',k);
const op=k=>n('action')+" === '"+k+"'",near=t=>and(t+' >= now - 5000',t+' <= now + 1800'),same=k=>n(k)+' === '+o(k);
const fields=['uid','name','gun','hp','pill','stim','healAt','shot','seen','ready','seq','by','ammo','reload'];
const mag=f=>or(...Array.from({length:36},(_,i)=>and(f('gun')+' === '+i,f('ammo')+' === '+weapons[2*i])));
const fresh=(f,uid)=>and(f('by')+" === '-'",f('reload')+' === 0',f('seq')+' === 0',f('uid')+' === '+uid,f('hp')+' === 100',f('pill')+' === 1',f('stim')+' === 1',f('healAt')+' === 0',f('shot')+' === 0',f('ready')+' === false',uid==='auth.uid'?near(f('seen')):and(f('seen')+' === 0',f('gun')+' === 0',f('name')+" === 'Ranger'"));
const initial=and('!data.exists()',op('create'),a+" === 'p0'",b+' === '+a,n('rev')+' === 1',n('start')+' === 0',near(n('created')),fresh(N,'auth.uid'));
const lobby=o('start')+' === 0',pairing=o('start')+' === 1',live=and(o('start')+' > 1',o('start')+' <= now',A('seen')+' >= now - 30000'),self=b+' === '+a;
const other=and(b+' !== '+a,B('uid')+" !== '-'",B('hp')+' > 0');
const member=or(...slots.map(k=>o(k+'/uid')+' === auth.uid'));
const validSlots=or(...slots.map((k,i)=>and(a+" === '"+k+"'",o('cap')+' > '+i)));
const join=and(op('join'),self,lobby,same('start'),'!'+member,validSlots,A('uid')+" === '-'",o('p0/seen')+' >= now - 30000',fresh(N,'auth.uid'));
const living=(f,k)=>and(f(k+'/uid')+" !== '-'",f(k+'/hp')+' > 0');
const even=x=>x+".matches(/^p[02468]$/)";
const rivals=or(...slots.map((k,i)=>and(a+" !== '"+k+"'",living(o,k),or(o('size')+' === 0',even(a)+' === '+!!(i%2)))));
const begin=and(op('start'),self,lobby,a+" === 'p0'",rivals,n('start')+' > now',n('start')+' <= now + 6000',...slots.map((k,i)=>or(and(o(k+'/uid')+" === '-'",or(o('size')+' === 0',o('cap')+' <= '+i)),and(o(k+'/ready')+' === true',o(k+'/seen')+' >= now - 30000'))));
const ready=and(lobby,self,same('start'),or(and(op('ready'),"newData.child("+a+").child('ready').isBoolean()"),and(op('gun'),N('ready')+' === false')));
const depart=and(or(and(op('leave'),self),and(op('timeout'),other,B('seen')+' < now - 30000',A('seen')+' >= now - 30000')),or(and(lobby,b+" === 'p0'",n('start')+' === -1'),and(lobby,b+" !== 'p0'",same('start'),fresh(T,"'-'")),and(o('start')+' > 0',same('start'),T('hp')+' === 0',T('by')+" === '-'")));
const fire=and(N('seq')+' === '+A('seq')+' + 1',N('ammo')+' === '+A('ammo')+' - 1',A('ammo')+' > 0',A('reload')+' <= now',near(N('shot')),N('shot')+' <= now + 350',or(...damage.map((d,i)=>and(A('gun')+' >= '+i*6,A('gun')+' < '+(i+1)*6,N('shot')+' >= '+A('shot')+' + '+interval[i],or(and(op('miss'),self),and(op('hit'),other,B('seen')+' >= now - 30000',or(o('size')+' === 0',even(a)+' !== '+even(b)),or(and(B('hp')+' > '+d,T('hp')+' === '+B('hp')+' - '+d,T('by')+" === '-'"),and(B('hp')+' <= '+d,T('hp')+' === 0',T('by')+' === '+a))))))));
const reload=and(op('reload'),self,A('reload')+' <= now',or(...Array.from({length:36},(_,i)=>and(A('gun')+' === '+i,A('ammo')+' < '+weapons[2*i],N('reload')+' >= now + '+(weapons[2*i+1]-350),N('reload')+' <= now + '+(weapons[2*i+1]+500)))));
const heal=(k,d)=>and(op(k),self,A(k)+' === 1',N(k)+' === 0',A('hp')+' < 100',near(N('healAt')),N('healAt')+' >= '+A('healAt')+' + 6000',or(and(A('hp')+' <= '+(100-d),N('hp')+' === '+A('hp')+' + '+d),and(A('hp')+' > '+(100-d),N('hp')+' === 100')));
const act=and(A('uid')+' === auth.uid',A('hp')+' > 0',or(lobby,rivals),or(begin,ready,depart,and(same('start'),or(and(op('ping'),self,A('seen')+' >= now - 30000',near(N('seen'))),and(live,or(fire,reload,heal('pill',25),heal('stim',40)))))));
const update=and('data.exists()',same('created'),same('public'),same('title'),same('cap'),same('size'),o('start')+' >= 0',o('created')+' >= now - 1800000',n('rev')+' === '+o('rev')+' + 1',or(join,act));
const code="auth != null && $code.matches(/^[A-Z2-9]{8}$/)";
const meta=['size','cap','title','actor','target','start','created','public','rev','action'];
const room={
 '.read':and(code,or('!data.exists()',member,and(lobby,or(...slots.map(k=>o(k+'/uid')+" === '-'"))))),
 '.write':and(code,'newData.exists()',a+'.matches(/^p[0-9]$/)',b+'.matches(/^p[0-9]$/)',or(initial,update)),
 '.validate':"newData.hasChildren("+JSON.stringify([...meta,...slots]).replaceAll('"',"'")+") && newData.child('public').isBoolean() && newData.child('start').isNumber() && newData.child('created').isNumber()"
};
for(const k of meta)room[k]={'.validate':true};
room.title={'.validate':"newData.isString() && newData.val().matches(/^[A-Za-z0-9 _-]{1,24}$/)"};
room.size={'.validate':"newData.isNumber() && newData.val() >= 0 && newData.val() <= 5 && newData.val() % 1 === 0 && (newData.val() === 0 || newData.val() * 2 === newData.parent().child('cap').val())"};
room.cap={'.validate':"newData.isNumber() && newData.val() >= 2 && newData.val() <= 10 && newData.val() % 1 === 0"};
const parent=k=>v('newData.parent()',k),who=parent('actor')+' === $slot',victim=parent('target')+' === $slot',action=(...ops)=>or(...ops.map(k=>parent('action')+" === '"+k+"'"));
const except=(...keys)=>and(...fields.filter(k=>!keys.includes(k)).map(same));
const shape="newData.hasChildren("+JSON.stringify(fields).replaceAll('"',"'")+")";
const transition=or(except(),and(action('create'),or(who,fresh(n,"'-'"))),and(action('join'),who),and(action('ping'),who,except('seen')),and(action('ready'),who,except('ready')),and(action('leave','timeout'),victim,or(and(parent('start')+' === 0',fresh(n,"'-'")),and(parent('start')+' > 0',except('hp')))),and(action('gun'),who,except('gun','ready','ammo')),and(action('reload'),who,except('ammo','reload')),and(action('hit','miss'),or(and(who,except('shot','seq','ammo')),and(action('hit'),victim,except('hp','by')))),...['pill','stim'].map(k=>and(action(k),who,except('hp','healAt',k))));
const seat=room.$slot={'.validate':and('$slot.matches(/^p[0-9]$/)',shape,transition,or(and('data.exists()',same('gun'),same('ammo')),and('data.exists()',action('hit','miss')),mag(n)))};
for(const k of fields)seat[k]={'.validate':true};
seat.name={'.validate':"newData.isString() && newData.val().matches(/^[A-Za-z0-9 _-]{1,14}$/)"};
seat.gun={'.validate':'newData.isNumber() && newData.val() >= 0 && newData.val() < 36 && newData.val() % 1 === 0'};
seat.$other={'.validate':false};
const host="root.child('strikebeamV3/rooms').child($code)",f=k=>v(host,k);
const board={'.read':"auth != null && query.orderByChild === 'seen' && query.limitToLast != null && query.limitToLast <= 50",'.indexOn':['seen'],$code:{
 '.write':and(code,f('p0/uid')+' === auth.uid',f('public')+' === true',or('!newData.exists()',and(f('start')+' === 0',n('seen')+' === '+f('p0/seen'),n('seen')+' >= now - 30000'))),
 '.validate':"newData.hasChildren(['seen','count'])",seen:{'.validate':'newData.isNumber()'},count:{'.validate':'newData.isNumber() && newData.val() >= 1 && newData.val() <= 10 && newData.val() % 1 === 0'},$other:{'.validate':false}
}};
for(const [k,path] of Object.entries({title:'title',hostName:'p0/name',cap:'cap',size:'size'}))board.$code[k]={'.validate':'newData.val() === '+f(path)};
board.$code['.validate']="newData.hasChildren(['title','hostName','seen','count','cap','size']) && "+n('count')+' <= '+f('cap');
const doc=JSON.parse(readFileSync('firebase/database.rules.json'));
doc.rules.strikebeamV3={rooms:{$code:room},public:board};
const u=doc.rules.strikebeamV1.users.$uid;
for(const key of ['callsign','accountType','updated'])u[key]={'.validate':true};
writeFileSync('firebase/database.rules.json',JSON.stringify(doc,null,2)+'\n');
