// Ready-made diagrams to start from. Each is plain DevArt diagram code, so it can be edited like any other diagram.
import type { DiagramType } from './types.ts';

export interface DiagramTemplate {
  id: string;
  name: string;
  description: string;
  type: DiagramType;
  code: string;
}

export const TEMPLATES: DiagramTemplate[] = [
  {
    id: 'microservices',
    name: 'Microservices with API gateway',
    description: 'Clients reach independent services through one gateway; each service owns its data store.',
    type: 'architecture',
    code: `title Microservices
direction right

Web app [icon: globe]
Mobile app [icon: phone]
API Gateway [icon: gateway, color: purple, description: "Auth, routing, rate limits"]
Services [icon: cluster, color: blue] {
  Users service [icon: server]
  Orders service [icon: server]
  Payments service [icon: card]
}
Data [icon: database, color: green] {
  Users DB [icon: database]
  Orders DB [icon: database]
  Payments DB [icon: database]
}
Cache [icon: cache, color: orange]

Web app, Mobile app > API Gateway: HTTPS
API Gateway > Users service, Orders service, Payments service
Users service <> Users DB
Orders service <> Orders DB
Payments service <> Payments DB
API Gateway > Cache [style: dashed]: sessions
Orders service > Payments service: charge`,
  },
  {
    id: 'cicd-pipeline',
    name: 'CI/CD pipeline',
    description: 'A push runs build and tests, publishes an image, and deploys to staging and then production.',
    type: 'architecture',
    code: `title CI/CD pipeline
direction right

Developer [icon: user]
Repository [icon: git-branch, color: gray]
CI [icon: settings, color: blue] {
  Build [icon: code]
  Unit tests [icon: check]
  Security scan [icon: shield]
}
Registry [icon: container, color: purple, description: "Versioned images"]
Staging [icon: cluster, color: orange]
Production [icon: cluster, color: green]
Monitoring [icon: chart]

Developer > Repository: git push
Repository > Build: webhook
Build > Unit tests > Security scan
Security scan > Registry: push image
Registry > Staging: deploy
Staging > Production: approve and promote
Production > Monitoring [style: dashed]: metrics`,
  },
  {
    id: 'three-tier',
    name: 'Three-tier web app',
    description: 'Presentation, application, and data tiers behind a CDN and load balancer.',
    type: 'architecture',
    code: `title Three-tier web app
direction right

User [icon: user]
CDN [icon: cache, color: orange]
Presentation tier [color: blue] {
  Load balancer [icon: load-balancer]
  Web server [icon: globe]
}
Application tier [color: purple] {
  App server 1 [icon: server]
  App server 2 [icon: server]
}
Data tier [color: green] {
  Primary DB [icon: database]
  Read replica [icon: database]
}

User > CDN: static assets
User > Load balancer: HTTPS
Load balancer > Web server
Web server > App server 1, App server 2
App server 1, App server 2 > Primary DB: writes
App server 1, App server 2 > Read replica: reads
Primary DB > Read replica [style: dashed]: replication`,
  },
  {
    id: 'event-driven',
    name: 'Event-driven with queue',
    description: 'Producers publish events to a broker; consumers process them independently, with a dead-letter queue.',
    type: 'architecture',
    code: `title Event-driven processing
direction right

Checkout service [icon: server, color: blue]
Inventory service [icon: server, color: blue]
Broker [icon: stream, color: purple] {
  Order events [icon: queue]
  Dead letters [icon: queue, color: red]
}
Consumers [color: green] {
  Email worker [icon: mail]
  Fulfilment worker [icon: function]
  Analytics worker [icon: chart]
}
Warehouse DB [icon: database]
Alerts [icon: bell, color: red]

Checkout service, Inventory service > Order events: publish
Order events > Email worker, Fulfilment worker, Analytics worker: subscribe
Fulfilment worker > Warehouse DB
Fulfilment worker > Dead letters [style: dashed]: on failure
Dead letters > Alerts`,
  },
  {
    id: 'oauth-flow',
    name: 'OAuth 2.0 login flow',
    description: 'Authorization code flow with PKCE between a browser, an app, an identity provider, and an API.',
    type: 'sequence',
    code: `title OAuth 2.0 authorization code flow
autoNumber on
User [icon: user]
App [icon: globe, color: blue]
Identity provider [icon: lock, color: purple]
API [icon: gateway, color: green]

User > App: Sign in
App --> User: Redirect to identity provider with code challenge
User > Identity provider: Log in and consent
alt [label: approved] {
  Identity provider --> App: Redirect with authorization code
  App > Identity provider: Exchange code and verifier for tokens
  activate Identity provider
  Identity provider --> App: Access and refresh tokens
  deactivate Identity provider
  App > API: Request with bearer token
  API --> App: Protected data
  App --> User: Signed in
}
else [label: denied] {
  Identity provider --> App: Error access_denied
  App --> User: Sign-in cancelled
}`,
  },
  {
    id: 'blog-erd',
    name: 'Blog database (ERD)',
    description: 'Users write posts, posts have comments and tags.',
    type: 'erd',
    code: `title Blog
users [icon: user, color: blue] {
  id uuid pk
  email string unique
  name string
  created_at timestamp
}
posts [icon: file, color: green] {
  id uuid pk
  author_id uuid fk
  title string
  slug string unique
  body text
  published_at timestamp
}
comments [icon: message, color: orange] {
  id uuid pk
  post_id uuid fk
  author_id uuid fk
  body text
  created_at timestamp
}
tags [color: purple] {
  id uuid pk
  name string unique
}
post_tags {
  post_id uuid fk
  tag_id uuid fk
}
posts.author_id > users.id: written by
comments.post_id > posts.id: on
comments.author_id > users.id: written by
post_tags.post_id > posts.id
post_tags.tag_id > tags.id`,
  },
  {
    id: 'blank-database',
    name: 'New database design',
    description: 'A relational design with one table to start from. Add tables, columns and relationships.',
    type: 'erd',
    code: `title New database
dialect postgres
users [icon: user, color: blue] {
  id uuid pk
  email varchar(255) unique not null
  created_at timestamptz default now()
}`,
  },
  {
    id: 'blank-documents',
    name: 'New document database',
    description: 'A MongoDB-style design with one collection to start from. Add collections, nested fields and references.',
    type: 'docdb',
    code: `title New document database
users [icon: user, color: blue] {
  _id objectId pk
  email string unique required
  created_at date default now()
}`,
  },
  {
    id: 'ecommerce-erd',
    name: 'E-commerce database (ERD)',
    description: 'Customers place orders of products; orders have line items, and products belong to categories.',
    type: 'erd',
    code: `title E-commerce
dialect postgres
customers [icon: user, color: blue] {
  id uuid pk
  email varchar(255) unique not null
  name text not null
  created_at timestamptz default now()
}
addresses [color: gray] {
  id uuid pk
  customer_id uuid not null -> customers.id
  line1 text not null
  city text not null
  country varchar(2) not null
}
categories [color: purple] {
  id uuid pk
  name text unique not null
}
products [icon: file, color: green] {
  id uuid pk
  category_id uuid -> categories.id
  name text not null
  price numeric(10, 2) not null
  stock int default 0
  index (category_id)
}
orders [icon: card, color: orange] {
  id uuid pk
  customer_id uuid not null -> customers.id
  shipping_address_id uuid -> addresses.id
  status text default 'pending'
  placed_at timestamptz default now()
}
order_items {
  order_id uuid -> orders.id
  product_id uuid -> products.id
  quantity int not null default 1
  unit_price numeric(10, 2) not null
  pk (order_id, product_id)
}
customers.id 1..1 -- 0..* orders.customer_id: places`,
  },
  {
    id: 'saas-erd',
    name: 'Multi-tenant SaaS (ERD)',
    description: 'Organisations with members, roles and projects; every row belongs to one tenant.',
    type: 'erd',
    code: `title Multi-tenant SaaS
dialect postgres
organizations [icon: home, color: purple] {
  id uuid pk
  name text not null
  slug varchar(63) unique not null
  plan text default 'free'
}
users [icon: user, color: blue] {
  id uuid pk
  email varchar(255) unique not null
  name text
}
memberships {
  organization_id uuid -> organizations.id
  user_id uuid -> users.id
  role text not null default 'member'
  pk (organization_id, user_id)
}
projects [icon: folder, color: green] {
  id uuid pk
  organization_id uuid not null -> organizations.id
  name text not null
  archived boolean default false
  index (organization_id)
}
tasks [icon: check, color: orange] {
  id uuid pk
  project_id uuid not null -> projects.id
  assignee_id uuid -> users.id
  title text not null
  done boolean default false
  due_date date
}
audit_log [color: gray] {
  id bigint pk auto
  organization_id uuid not null -> organizations.id
  actor_id uuid -> users.id
  action text not null
  at timestamptz default now()
}`,
  },
  {
    id: 'chat-erd',
    name: 'Chat app database (ERD)',
    description: 'Users join channels, post messages and react; messages can be replies.',
    type: 'erd',
    code: `title Chat
dialect postgres
users [icon: user, color: blue] {
  id uuid pk
  handle varchar(32) unique not null
  avatar_url text
}
channels [icon: message, color: green] {
  id uuid pk
  name text not null
  is_private boolean default false
}
channel_members {
  channel_id uuid -> channels.id
  user_id uuid -> users.id
  joined_at timestamptz default now()
  pk (channel_id, user_id)
}
messages [color: orange] {
  id bigint pk auto
  channel_id uuid not null -> channels.id
  author_id uuid not null -> users.id
  reply_to_id bigint -> messages.id
  body text not null
  sent_at timestamptz default now()
  index (channel_id, sent_at)
}
reactions {
  message_id bigint -> messages.id
  user_id uuid -> users.id
  emoji varchar(16) not null
  pk (message_id, user_id, emoji)
}`,
  },
  {
    id: 'store-documents',
    name: 'Online store (MongoDB)',
    description: 'Users, products with nested variants, and orders that embed their items and reference the buyer.',
    type: 'docdb',
    code: `title Online store
users [icon: user, color: blue] {
  _id objectId pk
  email string unique required
  name string
  addresses {
    street string
    city string
    country string
  }[]
  created_at date default now()
}
products [icon: file, color: green] {
  _id objectId pk
  name string required
  price decimal required
  tags string[]
  variants {
    sku string unique
    size string
    stock int default 0
  }[]
}
orders [icon: card, color: orange] {
  _id objectId pk
  user ref(users) required
  status string default pending
  items {
    product ref(products)
    quantity int required
    price decimal
  }[]
  placed_at date default now()
}
reviews {
  _id objectId pk
  product ref(products) required
  author ref(users) required
  rating int required
  body string
}`,
  },
  {
    id: 'chat-documents',
    name: 'Chat app (Firestore)',
    description: 'Rooms hold nested participants, messages reference their authors, and users keep a list of rooms.',
    type: 'docdb',
    code: `title Chat
users [icon: user, color: blue] {
  _id string pk
  display_name string required
  photo_url string
  room_ids ref(rooms)[]
}
rooms [icon: message, color: green] {
  _id string pk
  name string required
  created_at date default now()
  participants {
    user ref(users)
    role string
  }[]
  last_message {
    text string
    sent_at date
  }
}
messages [color: orange] {
  _id string pk
  room ref(rooms) required
  author ref(users) required
  text string required
  sent_at date default now()
  reactions {
    emoji string
    users ref(users)[]
  }[]
}`,
  },
];

export const templateById = (id: string) => TEMPLATES.find((t) => t.id === id);
