# Legan work management

People in a shared Workspace organize work, delegate it to Legan and review the results.

## Language

### People and work

**Workspace**:
The shared home for an organization’s members, teams, work and settings.
_Avoid_: Team, account

**Member**:
A person who belongs to a Workspace. A pending invitation alone does not confer membership.
_Avoid_: Account, invitee

**Team**:
A group within a Workspace that organizes its own Issues and Projects.
_Avoid_: Workspace, department

**Initiative**:
A goal that brings related Projects together, such as Q1 growth.
_Avoid_: Project, milestone

**Project**:
A coordinated effort with a specific outcome, such as a product launch. A Project can group Issues and Documents.
_Avoid_: Initiative, team

**Issue**:
A unit of work tracked by a Team under an identifier such as MKT-1. An Issue can belong to a Project or stand on its own.
_Avoid_: Ticket, task

**Sub-issue**:
An Issue that forms part of a parent Issue and has its own status and assignee.
_Avoid_: Checklist item, step

**Document**:
A written work with its own revisions and sharing permissions, such as a launch brief.
_Avoid_: Attachment, revision, artifact

**Deck**:
A Document made of Slides, presented on screen or downloaded as a PowerPoint file.
_Avoid_: Presentation, slideshow, artifact

**Slide**:
One page of a Deck, with a layout, a title, its text and the speaker notes.
_Avoid_: Page, card

**Reading**:
The view that shows a Document or Deck as one flowing column, where people read and edit its text.
_Avoid_: Edit mode, normal view

**Layout**:
The view that shows a Document as the A4 pages of its Word file, or a Deck as its 16:9 Slides. A Document can't be edited in Layout.
_Avoid_: Print layout, preview

**Deck**:
A Document made of Slides, such as a board update, that downloads as a PowerPoint file.
_Avoid_: Presentation, slideshow, artifact

**Slide**:
One page of a Deck, with a layout (Title, Action title, Chart, Two columns, Table or Section), a title, its text, a source line and speaker notes.
_Avoid_: Page, card

**Reading**:
The view of a Document or Deck as one flowing column of text, where a person reads and edits the words. A Deck in Reading is an outline with one section per Slide.
_Avoid_: Outline view, text mode

**Layout**:
The view of a Document or Deck as it will come out: A4 pages for a Document, Slides at 16:9 for a Deck. Choosing a Slide's layout, reordering, adding and deleting Slides happen here.
_Avoid_: Print layout, design view, preview

### Delegation, Work and review

**Work**:
The space where people collaborate with Legan on tasks, chats and code changes (corresponding to Linear's Workbench).
_Avoid_: Workbench

**Work item**:
An entry in the Work sidebar representing a task, conversation or automated run.
_Avoid_: Thread, agent item

**Chat**:
A conversation inside Work made of user and agent Turns.
_Avoid_: Session, prompt

**Turn**:
One user message or one agent response (reasoning, Run steps, text and artifacts) inside a Chat.
_Avoid_: Message, bubble

**Run step**:
One observable tool call or action inside a Turn that expands to show its detail and result.
_Avoid_: Tool trace, log line

**Environment**:
The repository or workspace target a Work run acts on.
_Avoid_: Sandbox, container

**Task**:
"Công việc" in Vietnamese. A task is an Issue: a person does it or delegates it to Legan, and Legan's work on it is an agent session on that Issue.
_Avoid_: Job, to-do, a separate Tasks area

**Local worker**:
A process on a person's computer that runs Legan's agent sessions with Claude Code or Codex against local files, one folder per Issue.
_Avoid_: Daemon, runner

**Change**:
A proposed code or document diff produced by a Work run for Review.
_Avoid_: Patch, PR

**Automation**:
A reusable instruction for Legan to carry out work when a trigger occurs.
_Avoid_: Run, result

**Run**:
One instance of Legan working on a request or carrying out an Automation.
_Avoid_: Automation, review

**Review**:
A request for a person to check proposed work, such as a draft email, document change or digest. An Issue can be in review while its associated Review still awaits a decision.
_Avoid_: Issue, approval

**Audience**:
The group of recipients proposed for an email after exclusions such as unsubscribed contacts.
_Avoid_: Contact list, all contacts

**Audience approval**:
A reviewer’s confirmation of who should receive an email. The sender still decides whether to send it.
_Avoid_: Send approval, delivery

**Partial delivery**:
An email delivery in which some recipients’ messages were accepted and others failed.
_Avoid_: Sent, failed
