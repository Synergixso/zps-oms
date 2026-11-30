# Official organisational structure and ranks (DEC-113)

All information here was read from the Zambia Police Service website on 30 Nov 2026. Where a detail is not stated
there, nothing is assumed and the item is listed for verification.

Pages read:

- Police Divisions (10 Provinces)
- The Divisional Office (Province)
- The Police District Office
- The Police Station
- Organocharts
- The Paramilitary Battalion
- The Protective Unit
- The Airport Division
- The TAZARA Division
- The Kamfinsa SPOM Mobile Unit

## 1. Provincial General Duties Divisions and Police Districts (loaded)

`src/server/db/official-structure.ts` loads the published Police Districts under each of the ten Provincial
Divisions. It runs at every start and in every environment.

- It is idempotent: a second run changes nothing.
- It never duplicates a district. The three synthetic placeholders took their official names:
  - Kitwe District Command (synthetic) → Kitwe Police District
  - Mufulira District Command (synthetic) → Mufulira Police District
  - Lusaka Central District Command (synthetic) → Lusaka Police District
- It never renames an official record.
- It fills the grade and commanding appointment only where they are empty.

**Commanding appointments by grade** (stored in `org_units.command_appointment`):

| Grade | Officer Commanding | Deputy Officer Commanding |
|---|---|---|
| A | Assistant Commissioner of Police | Senior Superintendent |
| B | Senior Superintendent | Superintendent |

**Districts loaded:**

| Division | Grade A | Grade B |
|---|---|---|
| Lusaka | Lusaka, Kafue | Chilanga, Chongwe |
| Copperbelt | Ndola, Kitwe, Chingola | Mufulira, Luanshya, Chililabombwe |
| Central | Kabwe Central | Serenje, Kapiri Mposhi, Mumbwa |
| Southern | Choma, Livingstone | Monze, Mazabuka |
| Eastern | Chipata | Lundazi, Petauke |
| Northern | Kasama | Luwingu, Mbala |
| Luapula | Mansa | Samfya, Nchelenge |
| Western | Mongu | Kaoma, Sesheke |
| North-Western | Solwezi | Mwinilunga, Zambezi |
| Muchinga | Chinsali, Nakonde | Mpika |

Each Division is headed by a Divisional Commander (Commissioner of Police).

**Police Stations and Posts.** The pages describe four kinds:

| Kind | Officer in Charge |
|---|---|
| Grade A station | Superintendent |
| Grade B station | Assistant Superintendent |
| Grade C station | Chief Inspector |
| Police Post | Inspector (from the Divisional Office page) |

`org_units.grade` supports grades A, B and C, and Police Posts sit under stations. The pages do not list the stations
of each district, so **no station was created**. The existing synthetic stations remain, marked "(synthetic)".

## 2. Specialised Divisions and formations

These sit in the tree as formations administered by Service Headquarters. They have their own units and never a
General Duties district. The pages do **not** state whom each formation reports to.

| Formation | Command (published) | Structure (published) | In ZPS-OMS |
|---|---|---|---|
| Kamfinsa Mobile Unit (SPOM), "SSG1" | Commanding Officer (Deputy Commissioner) | Administration, Training and Operations Sections; HQ, A, B, C, D and E Companies | Existing structure (DEC-078–080, DEC-105) |
| Paramilitary Battalion, "SSG3" | Commanding Officer, also called Battalion Commandant (Deputy Commissioner) | Three sections; HQ and A–E Companies | Formation only. Companies not loaded |
| Protective Unit | Commanding Officer (Deputy Commissioner) | Two sections; ten Divisional Protective Unit Officers | Formation only |
| Airport Division | Commanding Officer (Deputy Commissioner) | Sections; Grade B and C airport police stations; airstrip posts | Formation only. Stations not loaded (see 4) |
| TAZARA Division | Commanding Officer (Deputy Commissioner) | Three Grade C Police Districts (Lwitikila, Mpanda, Muchinga); Grade C stations; posts | Formation only. Districts not loaded (see 4) |

**Crime Prevention and Support Services.** The Divisional Office page describes it as a section in each Division,
responsible for coordinating operations and special support services. The page links to a separate directorate page,
which was not read. Its position above Division level is not stated. ZPS-OMS keeps its existing record, a formation
administered by Service Headquarters, pending verification.

## 3. Ranks

ZPS-OMS keeps its **existing twelve rank records** unchanged, and the registration Rank field lists exactly these:

1. Constable
2. Sergeant
3. Sub-Inspector
4. Inspector
5. Chief Inspector
6. Assistant Superintendent
7. Superintendent
8. Senior Superintendent
9. Chief Superintendent
10. Assistant Commissioner
11. Senior Assistant Commissioner
12. Commissioner of Police

No rank was added, renamed or removed, and no insignia images are used.

**Differences from the pages read, for administrative review:**

| Rank | On the pages read | In ZPS-OMS |
|---|---|---|
| Inspector General of Police | Yes | No rank record |
| Deputy Commissioner of Police | Yes | No rank record |
| Sub-Inspector | No | Yes |
| Chief Superintendent | No | Yes |
| Senior Assistant Commissioner / Assistant Commissioner | Written "… of Police" | Without "of Police" |

The Inspector General is held in ZPS-OMS as a command office (DEC-086), not as a rank. Constable is named in the
directive but does not appear on the pages read.

## 4. Discrepancies to verify

1. **Central Division.** The divisional description says "Kabwe Central District"; the Police Locator says "Kabwe".
   The divisional description was used.
2. **TAZARA district grading.** TAZARA publishes Grade C Police Districts, but the District Office page describes only
   Grades A and B.
3. **Airport Division counts.** The page says six sections but lists five. Its Office of the Commanding Officer is
   described in two different ways.
4. **Airport airstrips.** Mbala, Kalulushi and Mansa are listed both as Grade C stations and as airstrip Police Posts.
5. **Divisional Office counts.** The page states counts of sections and units that differ from its own lists.
6. **Kamfinsa departments.** The Kamfinsa Training Section is said to have seven departments, but six are named.
7. **Copied text.** The Protective Unit and Kamfinsa pages contain text that appears copied from other units.
8. **Organocharts.** The organisational charts (Appendices A–E) are embedded PDFs that could not be read. Appendix F,
   cited by the Divisions page, is not on the Organocharts page.
9. **Formation reporting.** The page set does not state the reporting line of any specialised formation, or the
   grading criteria for districts and stations.
