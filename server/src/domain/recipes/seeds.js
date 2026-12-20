// 10 built-in example recipes and idempotent database seeding.

import { newId } from '../ids.js';
import { validateRecipe } from './validation.js';

export const EXAMPLE_RECIPES = [
  {
    slug: 'three-quotes',
    name: 'Three quotes',
    description: 'Find 3 tradespeople, request quotes by email, call non-responders after 2 days, compare options, ask owner to pick one, and accept without payment details.',
    tags: ['quotes', 'maintenance', 'trades'],
    trigger: { kind: 'manual' },
    inputs: [
      { key: 'propertyId', label: 'Property ID', type: 'string', required: false },
      { key: 'job', label: 'Job description', type: 'string', required: true, default: 'Roof tile repair' },
      { key: 'trade', label: 'Trade', type: 'string', required: true, default: 'roofer' },
      { key: 'location', label: 'Location', type: 'string', required: true, default: 'Sample Town' },
      { key: 'maxSpendGBP', label: 'Max spend (GBP)', type: 'number', required: false, default: 500 },
    ],
    limits: {
      maxCallsPerRun: 5,
      maxCallMinutes: 8,
      maxSpendGBP: 500,
      mayCommit: false,
      expiresAfterDays: 14,
    },
    steps: [
      {
        id: 'find',
        type: 'research.find',
        name: 'Find 3 tradespeople',
        config: {
          trade: '{{inputs.trade}}',
          query: '{{inputs.trade}} {{inputs.location}}',
          count: 3,
        },
        next: 'sendEmails',
      },
      {
        id: 'sendEmails',
        type: 'email.send',
        name: 'Request quotes by email',
        config: {
          forEach: '{{steps.find.output.items}}',
          to: '{{item.email}}',
          subject: 'Quote request: {{inputs.job}}',
          body: 'Hello {{item.name}},\n\nCould you provide a quote and availability for {{inputs.job}} on behalf of {{owner.name}}?\n\nThank you.',
          commits: false,
        },
        next: 'waitReplies',
      },
      {
        id: 'waitReplies',
        type: 'wait.event',
        name: 'Wait up to 2 days for email replies',
        config: {
          kind: 'email.reply',
          timeout: '2d',
          all: true,
          matchThreadsFrom: 'sendEmails',
        },
        next: {
          onSuccess: 'compare',
          onTimeout: 'callNonResponders',
        },
      },
      {
        id: 'callNonResponders',
        type: 'call.place',
        name: 'Call non-responders for quotes',
        config: {
          forEach: '{{steps.waitReplies.output.noReply}}',
          to: '{{item.phone}}',
          contactId: '{{item.id}}',
          contactName: '{{item.name}}',
          mayCommit: false,
          gatherInfoOnly: true,
          brief: 'Ask for a quote and earliest availability for {{inputs.job}} on behalf of {{owner.name}}. Gather info only; do not commit.',
        },
        next: 'compare',
      },
      {
        id: 'compare',
        type: 'ai.decide',
        name: 'Compare quotes',
        config: {
          prompt: 'Compare received quotes and availability for {{inputs.job}} and produce a ranked shortlist.',
        },
        next: 'pick',
      },
      {
        id: 'pick',
        type: 'approval.ask',
        name: 'Owner picks winning quote',
        config: {
          title: 'Pick a quote for {{inputs.job}}',
          summary: '{{steps.compare.output.summary}}',
          choicesFrom: 'steps.compare.output.options',
          expiresInHours: 48,
        },
        next: {
          onSuccess: 'arrange',
          onFailure: 'giveUp',
          onExpired: 'giveUp',
        },
      },
      {
        id: 'arrange',
        type: 'email.send',
        name: 'Confirm winning quote',
        config: {
          to: '{{steps.pick.output.selected.email}}',
          subject: 'Proceeding with quote: {{inputs.job}}',
          body: 'Hello {{steps.pick.output.selected.name}},\n\nWe would like to proceed with your quote for {{inputs.job}}. {{owner.name}} will pay directly on completion.\n\nPlease confirm your start date.',
          commits: true,
        },
        next: 'logDone',
      },
      {
        id: 'logDone',
        type: 'log',
        name: 'Log chosen quote to property file',
        config: {
          entryType: 'maintenance',
          text: 'Selected quote for {{inputs.job}}: {{steps.pick.output.selected.name}} (£{{steps.pick.output.selected.priceGBP}}).',
        },
        next: null,
      },
      {
        id: 'giveUp',
        type: 'notify',
        name: 'Notify owner run ended without selection',
        config: {
          title: 'Three quotes finished without booking',
          message: 'No quote was approved for {{inputs.job}}.',
          priority: 'default',
        },
        next: null,
      },
    ],
  },

  {
    slug: 'generic-booking',
    name: 'Generic booking',
    description: 'Book an appointment or service: check whether email is available, wait 1 day, call if needed, verify limits, ask approval if needed, and add a tentative calendar event.',
    tags: ['booking', 'appointments'],
    trigger: { kind: 'manual' },
    inputs: [
      { key: 'business', label: 'Business contact', type: 'object', required: true },
      { key: 'purpose', label: 'Booking purpose', type: 'string', required: true, default: 'Routine inspection' },
      { key: 'preferredWindow', label: 'Preferred window', type: 'string', required: false, default: 'Next week mornings' },
      { key: 'maxSpendGBP', label: 'Max spend (GBP)', type: 'number', required: false, default: 250 },
    ],
    limits: {
      maxCallsPerRun: 3,
      maxCallMinutes: 8,
      maxSpendGBP: 250,
      mayCommit: false,
      expiresAfterDays: 7,
    },
    steps: [
      {
        id: 'checkChannel',
        type: 'branch',
        name: 'Route phone-only businesses directly to call',
        config: {
          rules: [
            { when: '!inputs.business.email && (!inputs.business.emails || inputs.business.emails.length == 0)', goto: 'call' },
          ],
          else: 'email',
        },
      },
      {
        id: 'email',
        type: 'email.send',
        name: 'Enquire by email',
        config: {
          to: '{{inputs.business.email}}',
          subject: 'Enquiry: {{inputs.purpose}}',
          body: 'Hello {{inputs.business.name}},\n\nCould you share availability ({{inputs.preferredWindow}}) and pricing for {{inputs.purpose}} on behalf of {{owner.name}}?',
          commits: false,
        },
        next: 'waitEmail',
      },
      {
        id: 'waitEmail',
        type: 'wait.event',
        name: 'Wait 1 day for email reply',
        config: {
          kind: 'email.reply',
          timeout: '1d',
          matchThreadsFrom: 'email',
        },
        next: {
          onSuccess: 'withinLimits',
          onTimeout: 'call',
        },
      },
      {
        id: 'call',
        type: 'call.place',
        name: 'Call business for availability and cost',
        config: {
          to: '{{inputs.business.phone}}',
          contactName: '{{inputs.business.name}}',
          mayCommit: false,
          gatherInfoOnly: true,
          brief: 'Enquire about availability ({{inputs.preferredWindow}}) and price for {{inputs.purpose}}.',
        },
        next: 'withinLimits',
      },
      {
        id: 'withinLimits',
        type: 'ai.decide',
        name: 'Check if proposed booking is within limits',
        config: {
          prompt: 'Assess whether the proposed booking price and window fit within maxSpendGBP {{inputs.maxSpendGBP}}.',
        },
        next: 'checkLimits',
      },
      {
        id: 'checkLimits',
        type: 'branch',
        name: 'Require approval if outside limits',
        config: {
          rules: [
            { when: 'steps.withinLimits.output.withinLimits == false', goto: 'approve' },
          ],
          else: 'approve',
        },
      },
      {
        id: 'approve',
        type: 'approval.ask',
        name: 'Approve tentative booking',
        config: {
          title: 'Approve booking: {{inputs.purpose}}',
          summary: '{{steps.withinLimits.output.summary}}',
          expiresInHours: 24,
        },
        next: {
          onSuccess: 'cal',
          onFailure: 'doneNotify',
          onExpired: 'doneNotify',
        },
      },
      {
        id: 'cal',
        type: 'calendar.add',
        name: 'Add tentative calendar event',
        config: {
          title: 'Tentative: {{inputs.purpose}} ({{inputs.business.name}})',
          calendar: 'personal',
          tentative: true,
        },
        next: 'doneNotify',
      },
      {
        id: 'doneNotify',
        type: 'notify',
        name: 'Notify owner of booking status',
        config: {
          title: 'Booking workflow update: {{inputs.purpose}}',
          message: '{{steps.withinLimits.output.summary}}',
        },
        next: null,
      },
    ],
  },

  {
    slug: 'chase-the-agent',
    name: 'Chase the agent',
    description: 'Email letting agent, wait 3 days, call if no reply, log response, wait until promised date + 1 day, send follow-up check, wait 2 days, and notify owner.',
    tags: ['agent', 'chase', 'maintenance'],
    trigger: { kind: 'manual' },
    inputs: [
      { key: 'propertyId', label: 'Property ID', type: 'string', required: false },
      { key: 'agentName', label: 'Agent name', type: 'string', required: true, default: 'Sample Lettings' },
      { key: 'agentEmail', label: 'Agent email', type: 'string', required: true, default: 'agent@sample.local' },
      { key: 'agentPhone', label: 'Agent phone', type: 'string', required: true, default: '+447700900110' },
      { key: 'issue', label: 'Issue to chase', type: 'string', required: true, default: 'Boiler service certificate' },
      { key: 'promisedDate', label: 'Promised completion date', type: 'string', required: false },
    ],
    limits: {
      maxCallsPerRun: 3,
      maxCallMinutes: 8,
      mayCommit: false,
      expiresAfterDays: 21,
    },
    steps: [
      {
        id: 'sendChase',
        type: 'email.send',
        name: 'Email letting agent',
        config: {
          to: '{{inputs.agentEmail}}',
          subject: 'Follow-up: {{inputs.issue}}',
          body: 'Hello {{inputs.agentName}},\n\nCould you provide an update on {{inputs.issue}} on behalf of {{owner.name}}?',
          commits: false,
        },
        next: 'waitInitial',
      },
      {
        id: 'waitInitial',
        type: 'wait.event',
        name: 'Wait 3 days for agent reply',
        config: {
          kind: 'email.reply',
          timeout: '3d',
          matchThreadsFrom: 'sendChase',
        },
        next: {
          onSuccess: 'checkReply',
          onTimeout: 'checkReply',
        },
      },
      {
        id: 'checkReply',
        type: 'branch',
        name: 'Call agent if no email reply',
        config: {
          rules: [
            { when: "steps.waitInitial.output.which == 'timeout'", goto: 'callAgent' },
          ],
          else: 'logResponse',
        },
      },
      {
        id: 'callAgent',
        type: 'call.place',
        name: 'Call agent for status update',
        config: {
          to: '{{inputs.agentPhone}}',
          contactName: '{{inputs.agentName}}',
          mayCommit: false,
          gatherInfoOnly: true,
          brief: 'Follow up on {{inputs.issue}} and ask for a firm completion date.',
        },
        next: 'logResponse',
      },
      {
        id: 'logResponse',
        type: 'log',
        name: 'Log agent response',
        config: {
          entryType: 'agent_chase',
          text: 'Chased {{inputs.agentName}} regarding {{inputs.issue}}.',
        },
        next: 'waitPromised',
      },
      {
        id: 'waitPromised',
        type: 'wait.duration',
        name: 'Wait until promised date + 1 day',
        config: {
          until: '{{inputs.promisedDate}}',
          offsetDays: 1,
          fallbackDays: 1,
        },
        next: 'checkDoneEmail',
      },
      {
        id: 'checkDoneEmail',
        type: 'email.send',
        name: 'Ask if action has been completed',
        config: {
          to: '{{inputs.agentEmail}}',
          subject: 'Checking completion: {{inputs.issue}}',
          body: 'Hello {{inputs.agentName}},\n\nHas {{inputs.issue}} now been done?',
          commits: false,
        },
        next: 'waitConfirm',
      },
      {
        id: 'waitConfirm',
        type: 'wait.event',
        name: 'Wait 2 days for completion confirmation',
        config: {
          kind: 'email.reply',
          timeout: '2d',
          matchThreadsFrom: 'checkDoneEmail',
        },
        next: {
          onSuccess: 'notifyOwner',
          onTimeout: 'notifyOwner',
        },
      },
      {
        id: 'notifyOwner',
        type: 'notify',
        name: 'Notify owner of final outcome',
        config: {
          title: 'Agent chase update: {{inputs.issue}}',
          message: 'Follow-up check completed ({{steps.waitConfirm.output.which}}).',
        },
        next: null,
      },
    ],
  },

  {
    slug: 'compliance-renewal',
    name: 'Compliance renewal',
    description: 'Triggered 42 days before compliance dueDate: notify owner, email agent/engineer, call if no reply after 3 days, seek approval, add tentative calendar slot, confirm on reply, and log.',
    tags: ['compliance', 'safety', 'calendar'],
    trigger: { kind: 'relativeDate', field: 'dueDate', offsetDays: -42 },
    inputs: [
      { key: 'propertyId', label: 'Property ID', type: 'string', required: false },
      { key: 'certificateType', label: 'Certificate type', type: 'string', required: true, default: 'Gas Safety CP12' },
      { key: 'dueDate', label: 'Due date', type: 'string', required: true },
      { key: 'agentEmail', label: 'Agent / engineer email', type: 'string', required: true, default: 'compliance@sample.local' },
      { key: 'agentPhone', label: 'Agent / engineer phone', type: 'string', required: true, default: '+447700900120' },
    ],
    limits: {
      maxCallsPerRun: 4,
      maxCallMinutes: 8,
      maxSpendGBP: 150,
      mayCommit: false,
      expiresAfterDays: 21,
    },
    steps: [
      {
        id: 'notifyStart',
        type: 'notify',
        name: 'Alert owner renewal window opened',
        config: {
          title: 'Compliance renewal due soon: {{inputs.certificateType}}',
          message: 'Due on {{inputs.dueDate}}. Starting outreach.',
        },
        next: 'emailAgent',
      },
      {
        id: 'emailAgent',
        type: 'email.send',
        name: 'Request renewal dates and quote',
        config: {
          to: '{{inputs.agentEmail}}',
          subject: 'Renewal enquiry: {{inputs.certificateType}} (due {{inputs.dueDate}})',
          body: 'Hello,\n\nPlease share available dates and fee for renewing {{inputs.certificateType}} before {{inputs.dueDate}} on behalf of {{owner.name}}.',
          commits: false,
        },
        next: 'waitAgent',
      },
      {
        id: 'waitAgent',
        type: 'wait.event',
        name: 'Wait 3 days for reply',
        config: {
          kind: 'email.reply',
          timeout: '3d',
          matchThreadsFrom: 'emailAgent',
        },
        next: {
          onSuccess: 'checkReply',
          onTimeout: 'checkReply',
        },
      },
      {
        id: 'checkReply',
        type: 'branch',
        name: 'Call if no email reply',
        config: {
          rules: [
            { when: "steps.waitAgent.output.which == 'timeout'", goto: 'callAgent' },
          ],
          else: 'approve',
        },
      },
      {
        id: 'callAgent',
        type: 'call.place',
        name: 'Call agent or engineer for renewal slots',
        config: {
          to: '{{inputs.agentPhone}}',
          mayCommit: false,
          gatherInfoOnly: true,
          brief: 'Request available appointment slots and cost for {{inputs.certificateType}} due {{inputs.dueDate}}.',
        },
        next: 'approve',
      },
      {
        id: 'approve',
        type: 'approval.ask',
        name: 'Approve renewal booking',
        config: {
          title: 'Approve {{inputs.certificateType}} renewal',
          summary: 'Approve booking and tentative date for {{inputs.certificateType}}.',
          expiresInHours: 48,
        },
        next: {
          onSuccess: 'calTentative',
          onFailure: 'logRenewal',
          onExpired: 'logRenewal',
        },
      },
      {
        id: 'calTentative',
        type: 'calendar.add',
        name: 'Add tentative inspection to calendar',
        config: {
          title: 'Tentative: {{inputs.certificateType}}',
          calendar: 'work',
          tentative: true,
        },
        next: 'waitConfirm',
      },
      {
        id: 'waitConfirm',
        type: 'wait.event',
        name: 'Wait for appointment confirmation',
        config: {
          kind: 'email.reply',
          timeout: '5d',
        },
        next: {
          onSuccess: 'calConfirmed',
          onTimeout: 'logRenewal',
        },
      },
      {
        id: 'calConfirmed',
        type: 'calendar.add',
        name: 'Confirm inspection on calendar',
        config: {
          title: 'Confirmed: {{inputs.certificateType}}',
          calendar: 'work',
          tentative: false,
          updateFromStep: 'calTentative',
        },
        next: 'logRenewal',
      },
      {
        id: 'logRenewal',
        type: 'log',
        name: 'Log renewal progress to property file',
        config: {
          entryType: 'compliance',
          text: 'Compliance renewal workflow processed for {{inputs.certificateType}} (due {{inputs.dueDate}}).',
        },
        next: null,
      },
    ],
  },

  {
    slug: 'remortgage-chase',
    name: 'Remortgage chase',
    description: 'Weekly scheduled chase across broker, solicitor, and lender contacts; wait 2 days for replies, summarise status, notify owner, and log.',
    tags: ['finance', 'remortgage', 'scheduled'],
    trigger: { kind: 'schedule', cron: '30 9 * * 1' },
    inputs: [
      { key: 'propertyId', label: 'Property ID', type: 'string', required: false },
      { key: 'reference', label: 'Application reference', type: 'string', required: true, default: 'REM-SAMPLE-01' },
      {
        key: 'recipients',
        label: 'Recipients',
        type: 'array',
        required: true,
        default: [
          { name: 'Sample Broker', email: 'broker@sample.local', role: 'broker' },
          { name: 'Sample Conveyancer', email: 'solicitor@sample.local', role: 'solicitor' },
        ],
      },
    ],
    limits: {
      maxCallsPerRun: 2,
      maxCallMinutes: 8,
      mayCommit: false,
      expiresAfterDays: 7,
    },
    steps: [
      {
        id: 'emailAll',
        type: 'email.send',
        name: 'Send weekly status request',
        config: {
          forEach: '{{inputs.recipients}}',
          to: '{{item.email}}',
          subject: 'Weekly remortgage update request: {{inputs.reference}}',
          body: 'Hello {{item.name}},\n\nCould you share this week’s status update on remortgage reference {{inputs.reference}} on behalf of {{owner.name}}?',
          commits: false,
        },
        next: 'waitReplies',
      },
      {
        id: 'waitReplies',
        type: 'wait.event',
        name: 'Wait 2 days for replies',
        config: {
          kind: 'email.reply',
          timeout: '2d',
          all: true,
          matchThreadsFrom: 'emailAll',
        },
        next: {
          onSuccess: 'summarise',
          onTimeout: 'summarise',
        },
      },
      {
        id: 'summarise',
        type: 'ai.decide',
        name: 'Summarise remortgage progress',
        config: {
          prompt: 'Summarise weekly remortgage updates and outstanding blockers.',
        },
        next: 'notifyOwner',
      },
      {
        id: 'notifyOwner',
        type: 'notify',
        name: 'Notify owner with weekly digest',
        config: {
          title: 'Remortgage weekly update ({{inputs.reference}})',
          message: '{{steps.summarise.output.summary}}',
        },
        next: 'logStatus',
      },
      {
        id: 'logStatus',
        type: 'log',
        name: 'Log remortgage update',
        config: {
          entryType: 'finance',
          text: 'Remortgage chase ({{inputs.reference}}): {{steps.summarise.output.summary}}',
        },
        next: null,
      },
    ],
  },

  {
    slug: 'book-a-viewing',
    name: 'Book a viewing',
    description: 'Extract agent phone and address from listing details, call to request a viewing slot, branch if booked, add tentative calendar entry, log, and notify.',
    tags: ['viewing', 'deals', 'acquisitions'],
    trigger: { kind: 'manual' },
    inputs: [
      { key: 'listingText', label: 'Listing details', type: 'string', required: true, default: '3-bed terrace at 12 Sample Street, Sample Town. Call Sample Estates on +447700900188.' },
      { key: 'preferredTimes', label: 'Preferred viewing times', type: 'string', required: false, default: 'Thursday afternoon' },
      { key: 'agentPhone', label: 'Agent phone (optional)', type: 'string', required: false, default: '+447700900188' },
      { key: 'address', label: 'Address (optional)', type: 'string', required: false, default: '12 Sample Street' },
    ],
    limits: {
      maxCallsPerRun: 2,
      maxCallMinutes: 8,
      mayCommit: false,
      expiresAfterDays: 7,
    },
    steps: [
      {
        id: 'extract',
        type: 'ai.decide',
        name: 'Extract agent phone and property address',
        config: {
          prompt: 'Extract agentPhone and address from listingText.',
        },
        next: 'callAgent',
      },
      {
        id: 'callAgent',
        type: 'call.place',
        name: 'Call agent to request viewing slot',
        config: {
          to: '{{steps.extract.output.agentPhone}}',
          mayCommit: false,
          gatherInfoOnly: true,
          brief: 'Enquire about viewing {{steps.extract.output.address}} during {{inputs.preferredTimes}} on behalf of {{owner.name}}.',
        },
        next: 'checkBooked',
      },
      {
        id: 'checkBooked',
        type: 'branch',
        name: 'Check if a viewing slot was pencilled in',
        config: {
          rules: [
            { when: 'steps.callAgent.output.booked == true', goto: 'addCal' },
          ],
          else: 'logViewing',
        },
      },
      {
        id: 'addCal',
        type: 'calendar.add',
        name: 'Add tentative viewing to calendar',
        config: {
          title: 'Tentative viewing: {{steps.extract.output.address}}',
          startAt: '{{steps.callAgent.output.startAt}}',
          calendar: 'work',
          tentative: true,
        },
        next: 'logViewing',
      },
      {
        id: 'logViewing',
        type: 'log',
        name: 'Log viewing enquiry',
        config: {
          entryType: 'viewing',
          text: 'Viewing call for {{steps.extract.output.address}} completed (booked={{steps.callAgent.output.booked}}).',
        },
        next: 'notifyOwner',
      },
      {
        id: 'notifyOwner',
        type: 'notify',
        name: 'Notify owner of viewing outcome',
        config: {
          title: 'Viewing update: {{steps.extract.output.address}}',
          message: '{{steps.callAgent.output.summary}}',
        },
        next: null,
      },
    ],
  },

  {
    slug: 'rental-evidence',
    name: 'Rental evidence',
    description: 'Find 3 local letting agents, call each for comparable rental valuations, produce a summary table, and notify owner.',
    tags: ['lettings', 'valuation', 'research'],
    trigger: { kind: 'manual' },
    inputs: [
      { key: 'propertyId', label: 'Property ID', type: 'string', required: false },
      { key: 'postcode', label: 'Postcode / Area', type: 'string', required: true, default: 'SW1A 1AA' },
      { key: 'bedrooms', label: 'Bedrooms', type: 'number', required: true, default: 2 },
      { key: 'propertyType', label: 'Property type', type: 'string', required: true, default: 'Terraced house' },
    ],
    limits: {
      maxCallsPerRun: 5,
      maxCallMinutes: 8,
      mayCommit: false,
      expiresAfterDays: 7,
    },
    steps: [
      {
        id: 'findAgents',
        type: 'research.find',
        name: 'Find 3 local letting agents',
        config: {
          trade: 'letting agent',
          query: 'letting agent {{inputs.postcode}}',
          count: 3,
        },
        next: 'callAgents',
      },
      {
        id: 'callAgents',
        type: 'call.place',
        name: 'Call letting agents for rental estimates',
        config: {
          forEach: '{{steps.findAgents.output.items}}',
          to: '{{item.phone}}',
          contactId: '{{item.id}}',
          contactName: '{{item.name}}',
          mayCommit: false,
          gatherInfoOnly: true,
          brief: 'Ask for current monthly rental evidence for a {{inputs.bedrooms}}-bed {{inputs.propertyType}} near {{inputs.postcode}}.',
        },
        next: 'summarise',
      },
      {
        id: 'summarise',
        type: 'ai.decide',
        name: 'Compile rental evidence summary table',
        config: {
          prompt: 'Summarise all letting agent estimates into a concise comparison summary.',
        },
        next: 'notifyOwner',
      },
      {
        id: 'notifyOwner',
        type: 'notify',
        name: 'Send rental evidence summary to owner',
        config: {
          title: 'Rental evidence for {{inputs.bedrooms}}-bed {{inputs.propertyType}} ({{inputs.postcode}})',
          message: '{{steps.summarise.output.summary}}',
        },
        next: null,
      },
    ],
  },

  {
    slug: 'cottage-suppliers',
    name: 'Cottage suppliers',
    description: 'Find 4 suppliers (cleaners, linen, maintenance), email them, wait 3 days, call non-responders, build a comparison, and notify owner.',
    tags: ['cottage', 'suppliers', 'quotes'],
    trigger: { kind: 'manual' },
    inputs: [
      { key: 'propertyId', label: 'Property ID', type: 'string', required: false },
      { key: 'serviceType', label: 'Service type', type: 'string', required: true, default: 'holiday cottage changeover cleaning' },
      { key: 'location', label: 'Location', type: 'string', required: true, default: 'Sample Village' },
      { key: 'details', label: 'Scope details', type: 'string', required: false, default: 'Weekly turnover and linen change' },
    ],
    limits: {
      maxCallsPerRun: 5,
      maxCallMinutes: 8,
      mayCommit: false,
      expiresAfterDays: 14,
    },
    steps: [
      {
        id: 'findSuppliers',
        type: 'research.find',
        name: 'Find 4 local suppliers',
        config: {
          trade: '{{inputs.serviceType}}',
          query: '{{inputs.serviceType}} {{inputs.location}}',
          count: 4,
        },
        next: 'emailSuppliers',
      },
      {
        id: 'emailSuppliers',
        type: 'email.send',
        name: 'Email suppliers for pricing',
        config: {
          forEach: '{{steps.findSuppliers.output.items}}',
          to: '{{item.email}}',
          subject: 'Supplier enquiry: {{inputs.serviceType}} ({{inputs.location}})',
          body: 'Hello {{item.name}},\n\nCould you share rates and availability for {{inputs.serviceType}} ({{inputs.details}}) on behalf of {{owner.name}}?',
          commits: false,
        },
        next: 'waitReplies',
      },
      {
        id: 'waitReplies',
        type: 'wait.event',
        name: 'Wait 3 days for supplier replies',
        config: {
          kind: 'email.reply',
          timeout: '3d',
          all: true,
          matchThreadsFrom: 'emailSuppliers',
        },
        next: {
          onSuccess: 'compare',
          onTimeout: 'callNonResponders',
        },
      },
      {
        id: 'callNonResponders',
        type: 'call.place',
        name: 'Call non-responding suppliers',
        config: {
          forEach: '{{steps.waitReplies.output.noReply}}',
          to: '{{item.phone}}',
          contactId: '{{item.id}}',
          contactName: '{{item.name}}',
          mayCommit: false,
          gatherInfoOnly: true,
          brief: 'Enquire about availability and rates for {{inputs.serviceType}} ({{inputs.details}}).',
        },
        next: 'compare',
      },
      {
        id: 'compare',
        type: 'ai.decide',
        name: 'Compare supplier quotes and availability',
        config: {
          prompt: 'Build a structured comparison of supplier responses for {{inputs.serviceType}}.',
        },
        next: 'notifyOwner',
      },
      {
        id: 'notifyOwner',
        type: 'notify',
        name: 'Notify owner with supplier comparison',
        config: {
          title: 'Cottage suppliers comparison: {{inputs.serviceType}}',
          message: '{{steps.compare.output.summary}}',
        },
        next: null,
      },
    ],
  },

  {
    slug: 'guest-enquiry',
    name: 'Guest enquiry',
    description: 'Triggered by inbound calls matching the cottage number: evaluate if owner intervention is needed, push urgent alert if yes, and log.',
    tags: ['cottage', 'inbound', 'triage'],
    trigger: { kind: 'inboundCall', match: { toSetting: 'cottageNumber' } },
    inputs: [
      { key: 'callerNumber', label: 'Caller number', type: 'string', required: false },
      { key: 'summary', label: 'Call summary', type: 'string', required: false },
      { key: 'transcript', label: 'Transcript', type: 'array', required: false },
    ],
    limits: {
      maxCallsPerRun: 1,
      maxCallMinutes: 5,
      mayCommit: false,
      expiresAfterDays: 3,
    },
    steps: [
      {
        id: 'triage',
        type: 'ai.decide',
        name: 'Assess if guest enquiry needs owner',
        config: {
          prompt: 'Determine whether this inbound cottage guest call needs immediate owner attention (needsOwner boolean).',
        },
        next: 'checkUrgent',
      },
      {
        id: 'checkUrgent',
        type: 'branch',
        name: 'Branch on needsOwner',
        config: {
          rules: [
            { when: 'steps.triage.output.needsOwner == true', goto: 'notifyUrgent' },
          ],
          else: 'logEnquiry',
        },
      },
      {
        id: 'notifyUrgent',
        type: 'notify',
        name: 'Send urgent notification to owner',
        config: {
          title: 'Urgent guest enquiry',
          message: 'Caller {{inputs.callerNumber}}: {{inputs.summary}}',
          priority: 'high',
        },
        next: 'logEnquiry',
      },
      {
        id: 'logEnquiry',
        type: 'log',
        name: 'Log guest enquiry',
        config: {
          entryType: 'guest_enquiry',
          text: 'Guest enquiry from {{inputs.callerNumber}}: {{inputs.summary}}',
        },
        next: null,
      },
    ],
  },

  {
    slug: 'ad-hoc-outreach',
    name: 'Ad hoc outreach',
    description: 'Auto-channel outreach to a contact, wait 2 days for reply, send follow-up if silent, summarise outcome, notify owner, and log.',
    tags: ['outreach', 'general'],
    trigger: { kind: 'manual' },
    inputs: [
      { key: 'contact', label: 'Contact', type: 'object', required: true },
      { key: 'subject', label: 'Subject', type: 'string', required: true, default: 'Quick enquiry' },
      { key: 'message', label: 'Message', type: 'string', required: true, default: 'Could you share an update?' },
    ],
    limits: {
      maxCallsPerRun: 2,
      maxCallMinutes: 8,
      mayCommit: false,
      expiresAfterDays: 7,
    },
    steps: [
      {
        id: 'outreach',
        type: 'email.send',
        name: 'Contact via auto channel',
        config: {
          channel: 'auto',
          to: '{{inputs.contact.email}}',
          phone: '{{inputs.contact.phone}}',
          contact: '{{inputs.contact}}',
          subject: '{{inputs.subject}}',
          body: 'Hello {{inputs.contact.name}},\n\n{{inputs.message}}\n\nOn behalf of {{owner.name}}.',
          commits: false,
        },
        next: 'waitReply',
      },
      {
        id: 'waitReply',
        type: 'wait.event',
        name: 'Wait 2 days for reply',
        config: {
          kind: 'email.reply',
          timeout: '2d',
          matchThreadsFrom: 'outreach',
        },
        next: {
          onSuccess: 'checkTimeout',
          onTimeout: 'checkTimeout',
        },
      },
      {
        id: 'checkTimeout',
        type: 'branch',
        name: 'Follow up if no reply',
        config: {
          rules: [
            { when: "steps.waitReply.output.which == 'timeout'", goto: 'followUp' },
          ],
          else: 'summarise',
        },
      },
      {
        id: 'followUp',
        type: 'email.send',
        name: 'Send polite follow-up email',
        config: {
          to: '{{inputs.contact.email}}',
          subject: 'Follow-up: {{inputs.subject}}',
          body: 'Hello {{inputs.contact.name}},\n\nJust checking back on the note above when you have a moment.',
          commits: false,
        },
        next: 'summarise',
      },
      {
        id: 'summarise',
        type: 'ai.decide',
        name: 'Summarise outreach outcome',
        config: {
          prompt: 'Summarise the outreach attempt and any response received.',
        },
        next: 'notifyOwner',
      },
      {
        id: 'notifyOwner',
        type: 'notify',
        name: 'Notify owner of outreach summary',
        config: {
          title: 'Outreach summary: {{inputs.subject}}',
          message: '{{steps.summarise.output.summary}}',
        },
        next: 'logOutreach',
      },
      {
        id: 'logOutreach',
        type: 'log',
        name: 'Log outreach',
        config: {
          entryType: 'outreach',
          text: 'Ad hoc outreach "{{inputs.subject}}": {{steps.summarise.output.summary}}',
        },
        next: null,
      },
    ],
  },
];

export async function ensureExampleRecipes(db) {
  let seeded = 0;
  for (const recipe of EXAMPLE_RECIPES) {
    const check = validateRecipe(recipe);
    if (!check.valid) {
      throw new Error(`Example recipe "${recipe.slug}" failed validation: ${check.errors.map((e) => e.message).join('; ')}`);
    }
    const existing = (await db.query('SELECT id FROM recipes WHERE slug = $1', [recipe.slug])).rows[0];
    if (existing) continue;

    const id = newId();
    await db.query(
      `INSERT INTO recipes (id, slug, name, description, version, enabled, is_example, trigger, inputs, limits, steps, tags)
       VALUES ($1, $2, $3, $4, 1, false, true, $5, $6, $7, $8, $9)
       ON CONFLICT (slug) DO NOTHING`,
      [
        id,
        recipe.slug,
        recipe.name,
        recipe.description || '',
        JSON.stringify(recipe.trigger || { kind: 'manual' }),
        JSON.stringify(recipe.inputs || []),
        JSON.stringify(recipe.limits || {}),
        JSON.stringify(recipe.steps || []),
        recipe.tags || [],
      ],
    );

    const inserted = (await db.query('SELECT id FROM recipes WHERE slug = $1', [recipe.slug])).rows[0];
    if (inserted?.id === id) {
      await db.query(
        `INSERT INTO recipe_versions (id, recipe_id, version, snapshot)
         VALUES ($1, $2, 1, $3)
         ON CONFLICT (recipe_id, version) DO NOTHING`,
        [newId(), id, JSON.stringify({ ...recipe, id, enabled: false, is_example: true, version: 1 })],
      );
      seeded += 1;
    }
  }
  return { seeded, total: EXAMPLE_RECIPES.length };
}
