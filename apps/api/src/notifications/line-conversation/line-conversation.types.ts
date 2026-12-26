export enum FlowType {
  DATE_PHOTO = 'DATE_PHOTO',
  COURT_RESULT = 'COURT_RESULT',
  CASE = 'CASE',
  TASK = 'TASK',
  TODO = 'TODO',
  EXPENSE = 'EXPENSE',
  ADVANCE = 'ADVANCE',
  LEAVE = 'LEAVE',
  TASK_REVIEW = 'TASK_REVIEW',
  /** A write the LINE AI proposed, waiting for the person's confirm. */
  AI_WRITE = 'AI_WRITE',
  APP_FEEDBACK = 'APP_FEEDBACK',
}

export enum ConversationStep {
  SELECT_ACTION = 'SELECT_ACTION',

  DATE_PHOTO_ASK = 'DATE_PHOTO_ASK',
  DATE_PHOTO_PICK_DATE = 'DATE_PHOTO_PICK_DATE',
  DATE_PHOTO_TIME = 'DATE_PHOTO_TIME',
  DATE_PHOTO_CASE_SEARCH = 'DATE_PHOTO_CASE_SEARCH',
  DATE_PHOTO_CASE_PICK = 'DATE_PHOTO_CASE_PICK',
  DATE_PHOTO_CONFIRM = 'DATE_PHOTO_CONFIRM',
  DATE_PHOTO_EDIT_PICK_FIELD = 'DATE_PHOTO_EDIT_PICK_FIELD',
  DATE_PHOTO_EDIT_VALUE = 'DATE_PHOTO_EDIT_VALUE',
  COURT_RESULT_OUTCOME = 'COURT_RESULT_OUTCOME',
  COURT_RESULT_DATE = 'COURT_RESULT_DATE',
  COURT_RESULT_TIME = 'COURT_RESULT_TIME',
  COURT_RESULT_KIND = 'COURT_RESULT_KIND',
  COURT_RESULT_CONFIRM = 'COURT_RESULT_CONFIRM',

  CASE_TITLE = 'CASE_TITLE',
  CASE_CLIENT_SEARCH = 'CASE_CLIENT_SEARCH',
  CASE_CLIENT_PICK = 'CASE_CLIENT_PICK',
  CASE_DESCRIPTION = 'CASE_DESCRIPTION',
  CASE_ASSIGNEE_PICK = 'CASE_ASSIGNEE_PICK',
  CASE_ASSIGNEE_ADD_MORE = 'CASE_ASSIGNEE_ADD_MORE',
  CASE_DEADLINE = 'CASE_DEADLINE',
  CASE_CONFIRM = 'CASE_CONFIRM',
  CASE_EDIT_PICK_FIELD = 'CASE_EDIT_PICK_FIELD',
  CASE_EDIT_VALUE = 'CASE_EDIT_VALUE',

  TASK_CASE_SEARCH = 'TASK_CASE_SEARCH',
  TASK_CASE_PICK = 'TASK_CASE_PICK',
  TASK_TITLE = 'TASK_TITLE',
  TASK_ASSIGNEE_PICK = 'TASK_ASSIGNEE_PICK',
  TASK_DUE_DATE = 'TASK_DUE_DATE',
  TASK_CONFIRM = 'TASK_CONFIRM',
  TASK_EDIT_PICK_FIELD = 'TASK_EDIT_PICK_FIELD',
  TASK_EDIT_VALUE = 'TASK_EDIT_VALUE',

  TASK_HANDOFF_NOTE = 'TASK_HANDOFF_NOTE',
  TASK_REJECT_REASON = 'TASK_REJECT_REASON',

  TODO_TITLE = 'TODO_TITLE',
  TODO_ASSIGNEE_PICK = 'TODO_ASSIGNEE_PICK',
  TODO_DUE_DATE = 'TODO_DUE_DATE',
  TODO_CONFIRM = 'TODO_CONFIRM',
  TODO_EDIT_PICK_FIELD = 'TODO_EDIT_PICK_FIELD',
  TODO_EDIT_VALUE = 'TODO_EDIT_VALUE',

  EXPENSE_MODE_PICK = 'EXPENSE_MODE_PICK',
  EXPENSE_RECEIPT = 'EXPENSE_RECEIPT',
  EXPENSE_AMOUNT = 'EXPENSE_AMOUNT',
  EXPENSE_DESCRIPTION = 'EXPENSE_DESCRIPTION',
  EXPENSE_CASE_SEARCH = 'EXPENSE_CASE_SEARCH',
  EXPENSE_CASE_PICK = 'EXPENSE_CASE_PICK',
  EXPENSE_CONFIRM = 'EXPENSE_CONFIRM',
  EXPENSE_EDIT_PICK_FIELD = 'EXPENSE_EDIT_PICK_FIELD',
  EXPENSE_EDIT_VALUE = 'EXPENSE_EDIT_VALUE',

  ADVANCE_RECIPIENT_PICK = 'ADVANCE_RECIPIENT_PICK',
  ADVANCE_AMOUNT = 'ADVANCE_AMOUNT',
  ADVANCE_NOTE = 'ADVANCE_NOTE',
  ADVANCE_CONFIRM = 'ADVANCE_CONFIRM',
  ADVANCE_EDIT_PICK_FIELD = 'ADVANCE_EDIT_PICK_FIELD',
  ADVANCE_EDIT_VALUE = 'ADVANCE_EDIT_VALUE',

  LEAVE_TYPE = 'LEAVE_TYPE',
  LEAVE_START = 'LEAVE_START',
  LEAVE_END = 'LEAVE_END',
  LEAVE_CONFIRM = 'LEAVE_CONFIRM',
  LEAVE_CANCEL_PICK = 'LEAVE_CANCEL_PICK',
  LEAVE_CANCEL_CONFIRM = 'LEAVE_CANCEL_CONFIRM',

  AI_WRITE_CONFIRM = 'AI_WRITE_CONFIRM',
  APP_FEEDBACK_DETAIL = 'APP_FEEDBACK_DETAIL',
}

export interface ConversationTarget {
  replyToken?: string;
  sourceType: 'user' | 'group' | 'room';
  groupId?: string;
  roomId?: string;
}

export interface SearchResultItem {
  id: string;
  label: string;
}

export interface ConversationSession {
  lineUserId: string;
  userId: string;
  firmId: string;
  flowType: FlowType | null;
  step: ConversationStep;
  data: Record<string, unknown>;
  searchResults?: SearchResultItem[];
  pagingOffset?: number;
  editingField?: string;
  target: ConversationTarget;
  createdAt: number;
  updatedAt: number;
}

/** Keep each Flex caption under its own action, including when the label wraps. */
export function withActionHints<T extends { contents: { footer: { contents: object[] } } }>(
  card: T, hints: string[],
) {
  const { footer } = card.contents;
  const columns = footer.contents.map((button, i) => ({
    type: 'box', layout: 'vertical', flex: 1, spacing: 'xs',
    contents: [
      button,
      { type: 'text', text: hints[i], size: 'xxs', color: '#52616B', align: 'center', wrap: true },
    ],
  }));
  return { ...card, contents: { ...card.contents, footer: { ...footer, contents: columns } } };
}
