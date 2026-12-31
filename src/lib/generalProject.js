// Project ids are text. Reserve a stable id per owner, independent of the display
// name, so two concurrent first tasks cannot create competing General projects.
export const generalId = entity => 'nectaros-general-' + (entity || 'household');
export const isGeneral = id => typeof id === 'string' && id.startsWith('nectaros-general-');
