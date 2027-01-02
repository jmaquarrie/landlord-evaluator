export function feedbackRefs(pr){
  const line=pr.body?.match(/^Feedback:[ \t]*([^\r\n]*)/im)?.[1]?.trim();
  const feedback=[];
  if(line && !/^none$/i.test(line)){
    for(const token of line.split(/[,\s]+/)){
      if(!/^F-[1-9]\d{0,8}$/.test(token))throw new Error('List completed IDs like Feedback: F-123, F-124');
      const id=Number(token.slice(2));
      if(!feedback.includes(id))feedback.push(id);
    }
  }
  return feedback;
}
