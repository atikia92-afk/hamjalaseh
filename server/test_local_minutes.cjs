'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {schema,validate}=require('./benchmark_local_minutes.cjs');
const segments=[
 {speaker:'S1',start:0,text:'من گزارش را آماده می‌کنم.'},
 {speaker:'S2',start:5,text:'به یک محل ذخیره بهتر نیاز داریم.'}
];
const report=()=>({title:'کنترل ساختگی',summary:'تهیه گزارش پیگیری می‌شود.',topics:[],decisions:[],
 actions:[{text:'تهیه گزارش',ownerSpeaker:'S1',dueText:null,segmentIds:[0],evidenceQuote:'من گزارش را آماده می‌کنم.'}],openQuestions:[],warnings:[]});
test('a verbatim commitment supports its speaker; unspecified owners remain allowed',()=>{
 validate(report(),segments,'compact-v2');
 const unassigned=report();unassigned.actions[0].ownerSpeaker=null;
 validate(unassigned,segments,'compact-v2');
});
test('fabricated or uncited quotes cannot pass structural evidence validation',()=>{
 const fabricated=report();fabricated.actions[0].evidenceQuote='من تا فردا گزارش را آماده می‌کنم.';
 assert.throws(()=>validate(fabricated,segments,'compact-v2'),/not found/);
 const uncited=report();uncited.actions[0].segmentIds=[1];
 assert.throws(()=>validate(uncited,segments,'compact-v2'),/not found/);
});
test('a quote from one speaker cannot establish ownership for another',()=>{
 const wrongOwner=report();wrongOwner.actions[0].ownerSpeaker='S2';
 assert.throws(()=>validate(wrongOwner,segments,'compact-v2'),/another speaker/);
});
test('proposals are excluded from agreed decisions while baseline stays reproducible',()=>{
 const proposal=report();proposal.decisions=[{text:'نیاز به ذخیره بهتر',status:'proposed',segmentIds:[1],evidenceQuote:segments[1].text}];
 assert.throws(()=>validate(proposal,segments,'compact-v2'),/Proposal/);
 validate(proposal,segments,'baseline-v1');
 assert.deepEqual(schema('compact-v2').properties.decisions.items.properties.status.enum,['agreed']);
});
