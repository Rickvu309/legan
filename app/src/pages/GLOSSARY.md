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
_Avoid_: Attachment, revision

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
The beta's "Công việc": a request a person handles or hands to Legan, with its conversation, Runs and output files.
_Avoid_: Job, to-do
Open: a Task and an Issue both track a piece of work, and the beta has not decided whether one becomes the other.

**Local worker**:
A process on a person's computer that runs Work tasks and beta Tasks with Claude Code, or beta Tasks with Codex, against local files.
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
