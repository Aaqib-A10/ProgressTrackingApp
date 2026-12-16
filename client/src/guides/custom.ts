import { LayoutGrid } from 'lucide-react'
import type { Guide } from './types'

/** The guide to what a company makes itself: its departments, their menus and dashboards, and its own tools. */
export const GUIDES_CUSTOM: Guide[] = [
  {
    id: 'custom-departments',
    title: 'Your own departments and tools',
    icon: LayoutGrid,
    tone: 'amber',
    paths: [],
    seenWith: ['/app/admin/company', '/app/custom'],
    summary: `Make departments, choose the menu and dashboard each one gets, and build tools of your own.`,
    what: `A company shapes Metriq to its own teams here. You make a department and pick its kind, which gives it a menu and a dashboard to start with. In the studio you then choose the blocks of its menu and the cards of its dashboard. You can also build a block of your own: a form or a list with the fields you choose.`,
    who: `A Super Admin, or someone given the Company settings power, makes departments and blocks. Members, Team Leads and Sub-Dept Leads use the result: their menu, their dashboard and the tools under "Our tools". The studio is an extra part that is switched on for each company.`,
    setup: {
      title: `Before you start: make a department`,
      who: `Super Admin`,
      text: `People belong to a department. Its kind is chosen once and does not change. "General" gives the shared tools, and you can make as many of those as you need. Each other kind can be made once.`,
      steps: [
        `Open "Company Settings" and the "Departments" tab.`,
        `Under "Add a department", type a "Name".`,
        `Pick a card under "Kind of work".`,
        `Press "Add department".`,
      ],
      to: '/app/admin/company',
    },
    sections: [
      {
        title: `Choose the menu of a department`,
        who: `Super Admin`,
        text: `The menu is made of blocks. Members and team leads each have their own menu. Taking a block out hides it and stops new entries in it. Nothing is deleted.`,
        steps: [
          `In the "Departments" tab, press "Open studio" beside the department. Once it has a menu of its own, the button says "Studio · own menus".`,
          `Pick whose menu you change with "View as".`,
          `Under "Blocks", drag a block into the menu, or press the plus on it.`,
          `Drag a block up or down under its heading to change the order. Press the cross to take it out.`,
          `Press "Save".`,
        ],
        to: '/app/admin/company',
      },
      {
        title: `Choose the cards of its dashboard`,
        who: `Super Admin`,
        text: `The dashboard is the home page of the people in the department. Each person sees their own data in the cards, and can still move or hide cards for themselves.`,
        steps: [
          `In the studio, open "Dashboard".`,
          `Under "Cards", drag a card onto the dashboard, or press the plus on it.`,
          `Set the width of each card: a third, two thirds or the whole row.`,
          `Press "Save".`,
        ],
        to: '/app/admin/company',
      },
      {
        title: `See it as a member or a team lead`,
        who: `Super Admin`,
        text: `The preview shows Metriq with the menu and the dashboard that person gets. The pages still load with your own access, and nothing is saved as anyone else.`,
        steps: [
          `In the studio, pick the role with "View as".`,
          `Press "Preview in the app".`,
          `In the bar at the top, press "Back to the studio" to go on, or "End preview" to stop.`,
        ],
        to: '/app/admin/company',
      },
      {
        title: `Build a tool of your own`,
        who: `Super Admin`,
        text: `A block of your own is a list of fields that people fill in. Use it for work that Metriq has no screen for. Every tool shows its entries as a table.`,
        steps: [
          `In the studio, press "New block" beside "Your own blocks".`,
          `Under "Start from", pick a ready set such as "Expenses", or pick "Empty".`,
          `Type a "Name". Under "Fields", name each field and pick its type, such as "Short text", "Number", "Date" or "Choice". Tick "Needed" on a field that must be filled in.`,
          `Under "Who sees what", choose what members see and whether they can add.`,
          `For a board or a calendar, set "Board by" to a choice field and "Calendar by" to a date field.`,
          `Press "Save". Then put the block into a menu in the studio.`,
        ],
        to: '/app/admin/company',
      },
      {
        title: `Add an entry to a tool`,
        text: `The tools your company made are in your menu under "Our tools". Each department that uses a tool has its own entries.`,
        steps: [
          `Open the tool from your menu and press "Add".`,
          `Fill in the fields. A field with a star must be filled in.`,
          `Press "Add" at the bottom of the window.`,
        ],
      },
      {
        title: `Find and change entries`,
        text: `You can change and delete the entries you added. A Team Lead or a Sub-Dept Lead can change every entry of the department. An entry you may not change opens for reading only.`,
        steps: [
          `Type in "Search", or click a column name to sort the table.`,
          `Click an entry, change it and press "Save". Press "Delete" to take it out.`,
          `On "Board", drag a card to another column to change its choice.`,
          `Press "CSV" to download the entries you see.`,
        ],
      },
    ],
    tips: [
      `Save before you leave the studio or start a preview. Changes that are not saved are lost.`,
      `The menu of a Super Admin does not change. Use the preview to open a tool as its people see it.`,
      `Renaming a field keeps the values people typed. Removing a field hides its values.`,
      `Deleting a block that has entries deletes the entries too. This cannot be undone.`,
      `A company can have up to 50 blocks of its own, and a block up to 30 fields.`,
    ],
    faq: [
      {
        q: `I made a block. Why does nobody see it?`,
        a: `A new block is in no menu yet. Drag it into the menu of a department in the studio and press "Save". People get it the next time their page loads.`,
      },
      {
        q: `Why is there no "Add" on a tool?`,
        a: `The block is set so that only team leads add. Ask your Team Lead to add the entry.`,
      },
      {
        q: `Why do I not see what my colleagues added?`,
        a: `The block is set to "Only what they added themselves (a form)". A member then sees their own entries. Team Leads see every entry of the department.`,
      },
    ],
  },
]
