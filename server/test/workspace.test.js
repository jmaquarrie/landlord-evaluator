import {describe,it,expect} from 'vitest';
import {agentFields} from '../src/domain/researchRules.js';
import {createProviders,createLlmProvider} from '../src/domain/recipes/providers.js';
import {validateRecipe} from '../src/domain/recipes/validation.js';

describe('workspace automations',()=>{
  it('reserves simulations for dry-run email, retaining the approval path by default',async()=>{
    const env={MAIL_WEBHOOK_URL:'https://example.test/webhook'};
    const live=await createProviders({env});
    expect(live.email.name).toBe('hermes');
    expect(live.email.webhookUrl).toBeFalsy();
    expect((await createProviders({env,dryRun:true})).email.name).toBe('mock');
  });

  it('uses an explicit terminal IF route without weakening missing target checks',()=>{
    const recipe={name:'Stop here',steps:[
      {id:'choose',type:'if',config:{rules:[{condition:'No reply',goto:'__end__'}],else:'later'}},
      {id:'later',type:'log',config:{text:'Proceed'}}]};
    expect(validateRecipe(recipe).errors).toEqual([]);
    recipe.steps[0].config.rules[0].goto='missing';
    expect(validateRecipe(recipe).valid).toBe(false);
  });

  it('checks published business contact details before exposing record tags',()=>{
    expect(agentFields({agentPhone:'+44 7700 900 111',agentWebsite:'https://127.0.0.1/',agentEmail:'bad;name@domain.test',agentName:' Jo ',password:'ignore'}))
      .toEqual({agentPhone:'+44 7700 900 111',agentName:'Jo'});
  });

  it('does not substitute a canned email if the builder agent is unavailable',async()=>{
    await expect(createLlmProvider().draftRecipe({prompt:'Log a note'})).rejects.toThrow(/Recipe AI Builder/);
    const draft={name:'Log',steps:[{id:'a',type:'log',config:{text:'Test'}}]};
    const llm=createLlmProvider({askAi:{url:'https://example.test',model:'workshop-builder'},
      fetchImpl:async(url,options)=>{
        expect(JSON.parse(options.body).model).toBe('workshop-builder');
        return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(draft)}}]})};
      }});
    expect(await llm.draftRecipe({prompt:'Log a note'})).toEqual(draft);
  });
});
