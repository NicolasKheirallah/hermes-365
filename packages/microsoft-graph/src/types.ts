export type SearchEntityType = "driveItem" | "listItem" | "site" | "message" | "chatMessage" | "event";

export interface SearchQueryInput {
  query: string;
  entityTypes?: SearchEntityType[];
  from?: number;
  size?: number;
}

export interface SearchHitSummary {
  hitId: string;
  rank: number;
  entityType: string;
  title: string;
  summary: string;
  webUrl: string | null;
  lastModifiedDateTime: string | null;
  untrustedFramedContent: string;
}

export interface SearchQueryResult {
  total: number;
  moreResultsAvailable: boolean;
  hits: SearchHitSummary[];
}

export interface MailMessageSummary {
  id: string;
  conversationId: string;
  subject: string;
  from: string;
  receivedDateTime: string;
  isRead: boolean;
  importance: string;
  hasAttachments: boolean;
  webLink: string | null;
  untrustedFramedPreview: string;
}

export interface MailMessageDetail extends MailMessageSummary {
  toRecipients: string[];
  ccRecipients: string[];
  untrustedFramedBody: string;
}

export interface CalendarAttendeeSummary {
  name: string;
  address: string;
  responseStatus: string;
}

export interface CalendarEventCreateInput {
  subject: string;
  startDateTime: string;
  endDateTime: string;
  timeZone?: string;
  bodyText?: string;
  attendees?: string[];
  isOnlineMeeting?: boolean;
  location?: string;
}

export interface CalendarEventCreated {
  id: string;
  subject: string;
  webLink: string | null;
  joinUrl: string | null;
}

export interface FindMeetingTimesInput {
  attendees: string[];
  durationMinutes?: number;
  startDateTime?: string;
  endDateTime?: string;
  maxCandidates?: number;
}

export interface MeetingTimeSuggestion {
  confidence: number;
  start: string;
  end: string;
  attendeeAvailability: Array<{ attendee: string; availability: string }>;
  suggestionReason: string;
}

export interface ScheduleItemSummary {
  scheduleId: string;
  availabilityView: string;
  busySlots: Array<{ start: string; end: string; status: string }>;
}

export interface PlannerTaskDetailsUpdateInput {
  description?: string;
  checklist?: Array<{ id: string; title: string; isChecked?: boolean }>;
  references?: Array<{ url: string; alias: string; type?: string }>;
}

export interface PlannerTaskFull {
  id: string;
  planId: string;
  bucketId: string;
  title: string;
  percentComplete: number;
  dueDateTime: string | null;
  assigneeIds: string[];
  appliedCategories: string[];
}

export interface SharePointUploadSessionResult {
  id: string;
  name: string;
  webUrl: string;
  size: number;
}

export interface SharePointVersionSummary {
  id: string;
  lastModifiedDateTime: string;
  size: number;
  lastModifiedBy: string | null;
}

export interface SharePointListSummary {
  id: string;
  displayName: string;
  webUrl: string;
  template: string | null;
}

export interface SharePointListItemSummary {
  id: string;
  webUrl: string;
  lastModifiedDateTime: string;
  fields: Record<string, unknown>;
  untrustedFramedFields: string;
}

export interface TodoListSummary {
  id: string;
  displayName: string;
  isOwner: boolean;
  wellknownListName: string;
}

export interface TodoTaskSummary {
  id: string;
  title: string;
  status: string;
  importance: string;
  dueDateTime: string | null;
  untrustedFramedBody: string;
}

export interface RelevantPersonSummary {
  id: string;
  displayName: string;
  mail: string | null;
  jobTitle: string | null;
  department: string | null;
}

export interface UserPresenceSummary {
  id: string;
  availability: string;
  activity: string;
  statusMessage: string | null;
}

export interface GraphInsightSummary {
  id: string;
  kind: "trending" | "used" | "shared";
  title: string;
  webUrl: string | null;
  resourceType: string | null;
  lastModifiedDateTime: string | null;
}

export interface OneNoteNotebookSummary {
  id: string;
  displayName: string;
  webUrl: string | null;
}

export interface OneNotePageSummary {
  id: string;
  title: string;
  webUrl: string | null;
  lastModifiedDateTime: string;
}

export interface OnlineMeetingSummary {
  id: string;
  subject: string;
  startDateTime: string;
  endDateTime: string;
  joinWebUrl: string | null;
}

export interface MeetingTranscriptSummary {
  id: string;
  meetingId: string;
  createdDateTime: string;
  contentUrl: string | null;
}

export interface MeetingAiInsightSummary {
  id: string;
  meetingId: string;
  createdDateTime: string | null;
  meetingNotes: Array<{ title: string; text: string }>;
  actionItems: Array<{ title: string; text: string; ownerDisplayName: string | null }>;
  untrustedFramedSummary: string;
}

export interface TeamsMessageContextSummary {
  id: string;
  createdDateTime: string;
  fromDisplayName: string;
  webUrl: string | null;
  untrustedFramedContent: string;
}

export interface GraphBatchRequestItem {
  id: string;
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
}

export interface GraphBatchResponseItem {
  id: string;
  status: number;
  headers?: Record<string, string>;
  body?: unknown;
}

export interface GraphDeltaResult {
  items: Array<Record<string, unknown>>;
  deltaLink: string | null;
  truncated: boolean;
}

export interface GraphSubscriptionInput {
  changeType: string;
  notificationUrl: string;
  lifecycleNotificationUrl?: string;
  resource: string;
  expirationDateTime: string;
  clientState: string;
  includeResourceData?: boolean;
}

export interface GraphSubscriptionSummary {
  id: string;
  resource: string;
  changeType: string;
  notificationUrl: string;
  expirationDateTime: string;
}

export interface CopilotRetrievalInput {
  queryString: string;
  dataSource: "sharePoint" | "oneDriveBusiness" | "externalItem";
  filterExpression?: string;
  maximumNumberOfResults?: number;
  resourceMetadata?: string[];
}

export interface CopilotRetrievalHit {
  webUrl: string;
  resourceType: string;
  sensitivityLabel: string | null;
  extracts: Array<{ text: string; relevanceScore?: number }>;
  untrustedFramedContent: string;
}

export interface CopilotSearchInput {
  query: string;
  pageSize?: number;
  dataSources?: Array<"oneDrive" | "sharePoint">;
}

export interface CopilotConversationSummary {
  id: string;
  createdDateTime: string;
  status: string;
}

export interface CopilotChatResponse {
  conversationId: string;
  replyText: string;
  untrustedFramedReply: string;
  citations: Array<{ title: string; url: string; snippet?: string }>;
}

export interface ExternalConnectionSummary {
  id: string;
  name: string;
  description: string;
  state: string;
}

export interface ExternalItemUpsertInput {
  connectionId: string;
  itemId: string;
  title: string;
  contentText: string;
  url: string;
  properties?: Record<string, unknown>;
  acl?: Array<{ type: "user" | "group" | "everyone"; value: string; accessType: "grant" | "deny" }>;
}
