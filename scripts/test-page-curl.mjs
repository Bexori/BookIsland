import test from 'node:test'
import assert from 'node:assert/strict'
import {curlProgress,shouldCompleteCurl,curlPoint,CURL_DURATION} from '../src/services/pageCurl/core.ts'
test('drag progress tracks displacement in both directions and clamps to the page',()=>{
 assert.equal(curlProgress(350,200,375,1),.4);assert.equal(curlProgress(20,170,375,-1),.4)
 assert.equal(curlProgress(350,400,375,1),0);assert.equal(curlProgress(350,-50,375,1),1)
})
test('one third distance or forward release speed commits; slow short drag cancels',()=>{
 assert.equal(shouldCompleteCurl(.34,0),true);assert.equal(shouldCompleteCurl(.15,.7),true)
 assert.equal(shouldCompleteCurl(.30,.1),false);assert.equal(shouldCompleteCurl(.1,-.7),false)
 assert.equal(shouldCompleteCurl(1,2,true),false);assert.equal(CURL_DURATION,300)
})
test('paper starts planar and the completed sheet is entirely outside the viewport',()=>{
 for(let i=0;i<=100;i++){const p=curlPoint(i/100,0);assert.ok(Math.abs(p.x-i/100)<1e-9);assert.equal(p.z,0);assert.equal(p.front,true);assert.ok(curlPoint(i/100,1).x<0)}
})
test('the middle of a turn has curvature and a separate back face without discontinuous positions',()=>{
 assert.ok(curlPoint(.6,.5).z>0);assert.equal(curlPoint(.8,.5).front,false)
 for(let p=0;p<1;p+=.01){const a=curlPoint(.7,p),b=curlPoint(.7,p+.001);assert.ok(Math.abs(b.x-a.x)<.02);assert.ok(Number.isFinite(a.z))}
})
