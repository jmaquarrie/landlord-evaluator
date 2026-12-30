export const localVoices = ['bm_george','bm_lewis','bm_daniel','bm_fable'];

// Keep high-confidence requests for the displayed snapshot off the chat provider.
export function briefAnswer(question, snapshot) {
  if (!snapshot?.facts) return '';
  const q = question.toLowerCase().trim().replace(/[.?!]+$/, '');
  const {inbox, tasks, agentManagement, rentLedger, portfolio, deals} = snapshot.facts;
  if (/^(read (my |the )?(brief|briefing)|give me (my |a )?briefing)$/.test(q)) return snapshot.summary;
  const n = ({
    'how many open projects': portfolio?.openProjects,
    'how many active properties': portfolio?.activeProperties,
    'how many new prospects': deals?.newCandidates,
    'how many tasks are due today': tasks?.dueTodayCount,
    'how many tasks are overdue': tasks?.overdueCount,
    'how many unread whatsapp messages': inbox?.unreadWhatsapp,
    'how many pending approvals': inbox?.pendingApprovals,
    'how many unread emails': inbox?.unreadEmails,
    'how many overdue tasks': tasks?.overdueCount,
    'how many overdue agent promises': agentManagement?.overdueCommitments,
    'how many rent issues': rentLedger?.issueCount,
  })[q.replace(/ (do i have|are there)$/, '')];
  return typeof n==='number' ? 'The last briefing shows ' + n + '.' : '';
}
