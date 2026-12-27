import assert from 'node:assert/strict';
import {createStreamRetryTracker,streamRetryDelay,MAX_STREAM_RETRY_DELAY,STREAM_RETRY_CLICK_RECHECK} from '../src/stream-error-retry.mjs';
const tracker=createStreamRetryTracker();
const chat='chat-a', q='question-1', first=100_000;
const error={questionId:q,error:true,available:true};
const observe=(o,at)=>tracker.observe(chat,o,at);
const status=()=>tracker.status(chat);
const click=(at,number)=>{
  const claim=tracker.claim(chat,at);
  assert.equal(claim?.number,number);
  assert.equal(tracker.claim(chat,at),null); // duplicate pane cannot double click
  tracker.finish(claim,true,at);
  assert.equal(status().attempts,number);
};
observe(error,first);click(first,1);
assert.equal(status().next_attempt_at,first+60_000);
observe({questionId:q,streaming:true},first+1_000);
assert.equal(status().phase,'regenerating');
assert.equal(status().attempts,1);
observe({error:true,available:true},first+30_000); // missing ID, same episode
assert.equal(tracker.claim(chat,first+59_999),null);
click(first+60_000,2);
assert.equal(status().next_attempt_at,first+180_000);
observe(error,first+120_000);
assert.equal(tracker.claim(chat,first+179_999),null);
click(first+180_000,3);
assert.equal(status().next_attempt_at,first+420_000);
observe(error,first+420_000);click(first+420_000,4); // no three-attempt limit
assert.equal(status().next_attempt_at,first+900_000);
assert.deepEqual([0,1,2,3,4,5,6,7,10000].map(streamRetryDelay),
 [0,60_000,120_000,240_000,480_000,960_000,1_920_000,MAX_STREAM_RETRY_DELAY,MAX_STREAM_RETRY_DELAY]);

// A failed/vanished click cannot consume a retry, but is rate-limited.
observe(error,first+900_000);
const failed=tracker.claim(chat,first+900_000);
tracker.finish(failed,false,first+900_000);
assert.equal(status().attempts,4);
assert.equal(status().next_attempt_at,first+900_000+STREAM_RETRY_CLICK_RECHECK);
assert.equal(tracker.claim(chat,first+900_001),null);
observe({...error,available:false},first+906_000);
assert.equal(tracker.claim(chat,first+906_000),null);
observe({...error,streaming:true},first+907_000);
assert.equal(tracker.claim(chat,first+907_000),null);
observe(error,first+908_000);
click(first+908_000,5);

// Stable completion is required; temporary alert disappearance does not reset
// the count or permit a rapid repeat when the same error reappears.
observe({questionId:q,completeKey:'answer'},first+910_000);
assert.equal(status().phase,'verifying');
assert.equal(tracker.pending(chat),true);
observe({questionId:q,completeKey:'answer'},first+911_001);
assert.equal(status().phase,'recovered');
assert.equal(tracker.pending(chat),false);
observe(error,first+912_000);
assert.equal(status().attempts,5);
assert.equal(tracker.claim(chat,first+912_000),null);
assert.equal(tracker.status('chat-b'),null);

// A verified new question is a fresh episode; elapsed time while a tab
// is closed never sends a click by itself.
observe({questionId:'question-2'},first+913_000);
assert.equal(status(),null);
observe({questionId:'question-2',error:true,available:true},first+914_000);
click(first+914_000,1);
assert.equal(status().next_attempt_at,first+974_000);
assert.equal(status().attempts,1);
console.log('immediate retry, exponential delays, cap, duplicate prevention, click failures, same-turn retention and new-turn reset passed');
