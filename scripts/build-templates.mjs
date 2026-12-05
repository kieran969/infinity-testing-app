/**
 * Maintainer helper. The app reads the JSON this writes, not this file.
 * Edit config/templates/*.json to change a sheet, then redeploy.
 * Run: node scripts/build-templates.mjs
 */
import { writeFileSync } from "fs";

const g = (clause, steps, extra = {}) => ({ clause, steps, ...extra });

const pf = (id, label, guidance, extra = {}) => ({
  id,
  label,
  type: "passfail",
  required: true,
  allowNa: true,
  guidance,
  ...extra,
});

const num = (id, label, unit, guidance, extra = {}) => ({
  id,
  label,
  type: "number",
  unit,
  required: true,
  allowNa: true,
  guidance,
  ...extra,
});

const text = (id, label, guidance, extra = {}) => ({
  id,
  label,
  type: extra.type || "text",
  required: extra.required !== false,
  allowNa: extra.allowNa !== false,
  guidance,
  ...extra,
});

const sections = [
  {
    id: "site",
    title: "Site, client and installer",
    summary: "Who the work is for, who did it, and the WA paperwork numbers.",
    standard: "AS/NZS 3000 · WA electrical licensing",
    mandatory: true,
    fields: [
      text("clientName", "Client name", g("Job record", ["Confirm the client on the ServiceM8 job."], { instrument: "Job record", acceptable: "Matches the person or company responsible for the site." }), { allowNa: false }),
      text("siteAddress", "Site address", g("Job record", ["Confirm the street address where the array, inverter or battery is installed."]), { allowNa: false }),
      text("jobNumber", "ServiceM8 job number", g("Job record", ["Use the ServiceM8 job number so the PDF files against the right job."]), { allowNa: false }),
      text("nmi", "NMI", g("Western Power / retailer meter", ["Read the NMI from the meter or the job notes.", "Do not copy a phone number or account number into this field."], { acceptable: "10 or 11 digit National Metering Identifier." })),
      text("meterNumber", "Meter number", g("Meter nameplate", ["Read the meter serial from the meter face or a photo of it."], { required: true })),
      { ...text("installerName", "Electrician", g("Licence", ["The person on site who tested and signs this sheet."]), { allowNa: false }), staff: { licence: "installerLicence", saa: "cecNumber", remember: true } },
      { ...text("installerLicence", "Electrician licence number", g("WA electrical licence", ["Enter the individual electrical worker licence number of the person signing."], { acceptable: "Current WA electrical worker licence." }), { allowNa: false }), staffOf: "installerName" },
      text("contractorLicence", "Contractor licence number", g("WA electrical contractor licence", ["Infinity's contractor licence is EC15355. Confirm it is the licence this job is lodged under."], { acceptable: "Current electrical contractor licence for the business lodging the Notice of Completion." })),
      { ...text("cecNumber", "SAA accreditation number", g("Solar Accreditation Australia (formerly CEC)", ["Filled from the staff list when you pick the electrician.", "For a subcontractor, enter their SAA accreditation number.", "Use N/A only if this job is electrical work outside SAA accreditation, and say why."])), staffOf: "installerName" },
      text("nocNumber", "Notice of Completion number", g("Building and Energy WA", ["Enter the Notice of Completion number once it is lodged.", "If you are still on site, choose N/A and write Not yet lodged."], { acceptable: "Number issued when the NOC is lodged, or N/A with that reason." })),
      text("escNumber", "Electrical Safety Certificate number", g("Building and Energy WA", ["Enter the Electrical Safety Certificate number once it is issued.", "On site, N/A with reason Not yet lodged is acceptable."])),
      {
        id: "testedAt",
        label: "Date and time of test",
        type: "date",
        required: true,
        allowNa: false,
        guidance: g("Record", ["The date and time you finished the tests on site."]),
      },
    ],
  },
  {
    id: "system",
    title: "System details",
    summary: "Equipment taken from the job notes and the data plates. Confirm every value.",
    standard: "AS/NZS 5033 · AS/NZS 4777.1 · AS/NZS 5139",
    mandatory: true,
    fields: [
      text("panelMake", "Panel make", g("AS/NZS 5033", ["Read the module data plate.", "Leave blank if the plate was not available and the notes do not state it."]), { when: ["pv"] }),
      text("panelModel", "Panel model", g("AS/NZS 5033", ["Read the full model from the module data plate."]), { when: ["pv"] }),
      num("panelQty", "Panel quantity", "", g("AS/NZS 5033", ["Count the modules, or use the quantity in the job notes if you have confirmed it on the roof."]), { when: ["pv"] }),
      num("panelWp", "Panel rating", "Wp", g("Module data plate", ["Use the nameplate STC wattage, not a measured value."]), { when: ["pv"] }),
      num("panelVoc", "Panel Voc (nameplate)", "V", g("Module data plate", ["Open-circuit voltage at STC from the data plate."]), { when: ["pv"] }),
      num("panelIsc", "Panel Isc (nameplate)", "A", g("Module data plate", ["Short-circuit current at STC from the data plate."]), { when: ["pv"] }),
      num("panelVmp", "Panel Vmp (nameplate)", "V", g("Module data plate", ["Maximum-power voltage from the data plate."]), { when: ["pv"] }),
      num("panelImp", "Panel Imp (nameplate)", "A", g("Module data plate", ["Maximum-power current from the data plate."]), { when: ["pv"] }),
      num("panelVocTempCoeff", "Panel Voc temperature coefficient", "%/°C", g("Module data plate or datasheet", ["Temperature coefficient of Voc (β Voc), usually about −0.25 to −0.30 %/°C.", "Used for the cold-morning maximum Voc check. Leave blank if neither the plate nor the datasheet shows it."]), { required: false, when: ["pv"] }),
      num("stringCount", "Number of strings", "", g("AS/NZS 5033", ["How many PV strings you will record tests for.", "The string test step repeats once per string."], { acceptable: "1 to 12." }), { when: ["pv"], allowNa: false, minOk: 1, maxOk: 12 }),
      text("stringLayout", "String layout", g("AS/NZS 5033", ["Example: 8+7. Module counts per string."]), { when: ["pv"] }),
      text("inverterMake", "Inverter make", g("AS/NZS 4777.1", ["Read the inverter data plate."])),
      text("inverterModel", "Inverter model", g("AS/NZS 4777.1", ["Full model, including any GEN24 / hybrid suffix on the plate."])),
      text("inverterSerial", "Inverter serial", g("AS/NZS 4777.1", ["Read the serial from the inverter data plate, not from the box."])),
      num("inverterKw", "Inverter AC rating", "kW", g("Inverter data plate", ["Rated AC output from the plate."])),
      num("inverterKva", "Inverter rating", "kVA", g("Inverter data plate", ["Rated apparent power if the plate shows kVA. N/A if the plate only states kW."])),
      num("inverterRatedAcA", "Inverter rated AC output current", "A", g("Inverter data plate", ["Rated (nominal) AC output current per phase from the plate."]), { required: false }),
      num("inverterMaxDcV", "Inverter max DC input voltage", "V", g("Inverter data plate", ["Maximum PV input voltage from the plate. The coldest-morning string Voc must stay below it."]), { required: false, when: ["pv"] }),
      num("inverterMpptCount", "Number of MPPTs", "", g("Inverter data plate or datasheet", ["How many MPPT inputs the inverter has."]), { required: false, when: ["pv"] }),
      num("inverterMpptMinV", "MPPT range minimum", "V", g("Inverter data plate or datasheet", ["Lower end of the MPPT operating range."]), { required: false, when: ["pv"] }),
      num("inverterMpptMaxV", "MPPT range maximum", "V", g("Inverter data plate or datasheet", ["Upper end of the MPPT operating range."]), { required: false, when: ["pv"] }),
      num("inverterMaxInputA", "Max input current per MPPT", "A", g("Inverter data plate", ["Maximum DC operating input current per MPPT."]), { required: false, when: ["pv"] }),
      num("inverterMaxIscA", "Max short-circuit current per MPPT", "A", g("Inverter data plate", ["Maximum PV short-circuit current per MPPT."]), { required: false, when: ["pv"] }),
      text("inverterBackupRating", "Backup / EPS output rating", g("Inverter data plate", ["Backup port rating as printed, for example 10 kVA or 43.5 A."]), { required: false }),
      {
        id: "inverterPhases",
        label: "Phases",
        type: "select",
        required: true,
        allowNa: true,
        options: ["1", "3"],
        guidance: g("AS/NZS 4777.1", ["1 for single phase, 3 for three phase.", "This drives the phase-rotation checks."]),
      },
      text("batteryMake", "Battery make", g("AS/NZS 5139", ["Read the battery data plate."]), { when: ["battery"] }),
      text("batteryModel", "Battery model", g("AS/NZS 5139", ["Full model from the battery data plate."]), { when: ["battery"] }),
      text("batterySerial", "Battery serial", g("AS/NZS 5139", ["Serial from the battery data plate or module stack label the manufacturer tells you to record."]), { when: ["battery"] }),
      num("batteryKwh", "Battery capacity", "kWh", g("Battery data plate", ["Usable or nameplate energy as printed. Say which in the note if both are printed."]), { when: ["battery"] }),
      num("batteryVoltage", "Battery nominal voltage", "V", g("Battery data plate", ["Nominal DC voltage from the plate."]), { when: ["battery"] }),
      num("batteryModuleCount", "Battery modules", "", g("Battery data plate / job documents", ["How many battery modules are installed. Capacity above is the total."]), { required: false, when: ["battery"] }),
      num("batteryVoltageMin", "Battery operating voltage minimum", "V", g("Battery data plate or datasheet", ["Lower end of the operating voltage range."]), { required: false, when: ["battery"] }),
      num("batteryVoltageMax", "Battery operating voltage maximum", "V", g("Battery data plate or datasheet", ["Upper end of the operating voltage range."]), { required: false, when: ["battery"] }),
      num("batteryMaxChargeA", "Battery max charge current", "A", g("Battery data plate or datasheet", ["Maximum continuous charge current for the installed bank."]), { required: false, when: ["battery"] }),
      num("batteryMaxDischargeA", "Battery max discharge current", "A", g("Battery data plate or datasheet", ["Maximum continuous discharge current for the installed bank."]), { required: false, when: ["battery"] }),
      text("backupCircuits", "Backup / EPS circuits", g("AS/NZS 4777.1 · AS/NZS 5139", ["List the circuits supplied in backup, for example fridge, lighting, power circuit 4.", "N/A with reason if this system has no backup output."]), { type: "textarea" }),
    ],
  },
  {
    id: "visual",
    title: "Visual inspection",
    summary: "AS/NZS 3000 Section 8.2 for the circuits installed or altered on this job.",
    standard: "AS/NZS 3000:2018 Clause 8.2",
    mandatory: true,
    fields: [
      pf("visDirectContact", "Basic protection against direct contact", g("AS/NZS 3000:2018 Clause 8.2", [
        "Look at every new or altered enclosure, isolator and terminal cover.",
        "Confirm no live parts are exposed at the intended IP rating.",
      ], { instrument: "Visual, covers removed only where required and supplies isolated", safety: "Isolate and prove dead before removing covers.", acceptable: "Pass if basic protection is complete for the work you did." })),
      pf("visEnclosures", "Enclosures, glands and cable entries", g("AS/NZS 3000:2018 Clause 8.2", [
        "Check glands, lids and unused entries on new switchgear, the inverter and the battery.",
        "Outdoor gear needs the IP the equipment was selected for.",
      ], { safety: "Do not open a wet enclosure onto live gear.", acceptable: "Pass if entries are sealed and lids fit." })),
      pf("visConductors", "Conductor selection and sizing", g("AS/NZS 3000:2018 Clause 8.2", [
        "Confirm CSA, insulation type and voltage rating suit the current and how the cable is installed.",
        "Record sizes in the cable section. This item is the visual confirmation.",
      ], { acceptable: "Pass if the installed cables match the design for the circuits you altered." })),
      pf("visProtectionDevices", "Protective devices selected and rated", g("AS/NZS 3000:2018 Clause 8.2", [
        "Check breaker and fuse ratings against cable rating and prospective fault current.",
        "DC string protection, where fitted, must match the module and 5033 rules.",
      ], { acceptable: "Pass if devices protect the conductors and are rated for the fault level." })),
      pf("visIsolation", "Isolation and switching devices", g("AS/NZS 3000:2018 Clause 8.2 · Clause 2.3.2", [
        "Confirm each new supply can be isolated: grid, inverter AC, PV DC, battery.",
        "Devices must switch the required poles and be able to be secured where the standard requires it.",
      ], { acceptable: "Pass if every source you installed can be isolated." })),
      pf("visIdentification", "Circuit identification", g("AS/NZS 3000:2018 Clause 8.2", [
        "New and altered circuits labelled at the board.",
        "Signage is recorded again on the signage step. This item is the circuit schedule.",
      ], { acceptable: "Pass if a person can identify the circuits without guessing." })),
      pf("visTerminations", "Terminations and connections", g("AS/NZS 3000:2018 Clause 8.2", [
        "Tug-test and look at terminations you made.",
        "Correct ferrules, torque where the gear specifies it, no stray strands, polarity marked.",
      ], { safety: "Prove dead before touching terminals. PV cables can be live in daylight.", acceptable: "Pass if terminations are tight, supported and correctly polarised." })),
      pf("visEnvironment", "Environmental and mechanical protection", g("AS/NZS 3000:2018 Clause 8.2 · AS/NZS 5033", [
        "UV, water, sharp edges, and roof traffic.",
        "DC cable in conduit or equivalent protection where 5033 requires it.",
      ], { acceptable: "Pass if the wiring method suits the location." })),
      pf("visRcdPresent", "RCDs installed where required", g("AS/NZS 3000:2018 Clause 2.6 and 8.2", [
        "Confirm RCD protection on circuits that require it, including any new final subcircuits.",
        "Check the inverter manufacturer's RCD type (often Type A, sometimes Type B).",
      ], { acceptable: "Pass if required RCDs are fitted and are the right type." })),
      pf("visFaultRating", "Gear rated for prospective fault current", g("AS/NZS 3000:2018 Clause 2.5 and 8.2", [
        "Confirm new switchgear interrupting capacity covers the prospective short-circuit current at that point.",
        "Include the contribution the inverter or battery manufacturer states, if any.",
      ], { acceptable: "Pass if the device kA rating is at least the calculated or network fault level." })),
    ],
  },
  {
    id: "earthing",
    title: "Earthing continuity",
    summary: "Continuity of the earthing system for the work installed or altered, with resistance values.",
    standard: "AS/NZS 3000:2018 Clause 8.3.3 · AS/NZS 5033",
    mandatory: true,
    fields: [
      num("mainEarthOhms", "Main earth conductor continuity", "Ω", g("AS/NZS 3000:2018 Clause 8.3.3", [
        "Isolate all supplies, including PV and battery, and prove dead.",
        "Null the leads.",
        "Measure from the earth electrode connection to the main earth bar.",
      ], { instrument: "Low-resistance ohmmeter, 0.01 Ω resolution. Null the leads.", connect: "Across the main earthing conductor.", safety: "All sources isolated. Do not disconnect the earth of a live installation to test it.", acceptable: "A low value consistent with the conductor. Flag over 0.5 Ω until you have checked length and size." }), { maxOk: 0.5, photoEvidence: true }),
      num("bondingOhms", "Bonding conductor continuity", "Ω", g("AS/NZS 3000:2018 Clause 8.3.3", [
        "Null the leads.",
        "Measure each new or altered bonding conductor: water, gas, or structural bonds touched by this job.",
      ], { instrument: "Low-resistance ohmmeter. Null the leads.", connect: "From the earth bar to the far end of each bonding conductor.", safety: "Isolate supplies first if you must disconnect a bond. Do not leave a bond off.", acceptable: "Low resistance for the conductor installed. Flag over 0.5 Ω." }), { maxOk: 0.5 }),
      num("peContinuityOhms", "Protective earth continuity", "Ω", g("AS/NZS 3000:2018 Clause 8.3.3", [
        "Null the leads.",
        "Measure from the main earth bar to the earth terminal of each new circuit, the inverter earth and exposed metal you are required to earth.",
        "Record the highest reading.",
      ], { instrument: "Low-resistance ohmmeter. Null the leads.", connect: "Earth bar to the far protective earth.", safety: "Installation isolated and proved dead.", acceptable: "Low resistance. For short finals, anything over 0.5 Ω needs a reason. Long runs can be higher — check CSA and length before you pass it." }), { maxOk: 0.5, photoEvidence: true }),
      num("arrayFrameOhms", "Array frame and module earthing continuity", "Ω", g("AS/NZS 5033 · AS/NZS 3000:2018 Clause 8.3.3", [
        "Isolate the PV array DC.",
        "Null the leads.",
        "Measure from the array earth connection back to the earth bar, and spot-check frame members and module frames the manufacturer says to bond.",
      ], { instrument: "Low-resistance ohmmeter. Null the leads.", connect: "Earth bar or array earth lug to frames.", safety: "Array isolated. Modules can still hold voltage — do not pull connectors as a continuity method.", acceptable: "Low resistance, flag over 0.5 Ω. Equipotential bonding must be continuous." }), { when: ["pv"], maxOk: 0.5, photoEvidence: true }),
      num("inverterEarthOhms", "Inverter enclosure earth continuity", "Ω", g("AS/NZS 4777.1 · AS/NZS 3000:2018 Clause 8.3.3", [
        "Isolate AC and DC.",
        "Measure from the inverter earth stud or chassis to the earth bar.",
      ], { instrument: "Low-resistance ohmmeter.", connect: "Inverter protective earth to the switchboard earth bar.", safety: "Follow the inverter discharge time before you touch DC terminals.", acceptable: "Low resistance, flag over 0.5 Ω." }), { maxOk: 0.5 }),
      num("batteryEarthOhms", "Battery enclosure earth continuity", "Ω", g("AS/NZS 5139 · AS/NZS 3000:2018 Clause 8.3.3", [
        "Isolate the battery at its isolator.",
        "Measure from the battery chassis earth to the earth bar.",
      ], { instrument: "Low-resistance ohmmeter.", connect: "Battery protective earth to the earth bar.", safety: "Battery isolator open. Do not short battery terminals.", acceptable: "Low resistance, flag over 0.5 Ω." }), { when: ["battery"], maxOk: 0.5 }),
      pf("equipotentialPass", "Equipotential bonding complete", g("AS/NZS 5033 · AS/NZS 3000 Clause 8.3.3", [
        "Walk the bonds. Every required frame, rail and enclosure is bonded.",
        "No painted joints left as the only earth path unless the manufacturer allows it.",
      ], { acceptable: "Pass only if bonding is continuous for the equipment installed." })),
    ],
  },
  {
    id: "ac-tests",
    title: "AC insulation, polarity, connections and fault-loop",
    summary: "AS/NZS 3000 Section 8 tests on the AC circuits installed or altered.",
    standard: "AS/NZS 3000:2018 Clauses 8.3.4 to 8.3.7",
    mandatory: true,
    fields: [
      {
        id: "acIrTestVoltage",
        label: "AC insulation test voltage",
        type: "select",
        required: true,
        allowNa: true,
        options: ["250 V", "500 V", "1000 V"],
        guidance: g("AS/NZS 3000:2018 Clause 8.3.4", [
          "For normal 230/400 V circuits use 500 V d.c.",
          "Use 250 V only where the clause allows it because of connected electronics. Disconnect the inverter and battery electronics if you can, and test the wiring at 500 V.",
        ], { instrument: "Insulation tester, 500 V d.c. for these circuits.", acceptable: "500 V d.c. for LV circuits up to 500 V." }),
      },
      num("acIrMohm", "AC insulation resistance", "MΩ", g("AS/NZS 3000:2018 Clause 8.3.4", [
        "Isolate the circuit. Electronics unplugged or isolated so you are testing the wiring.",
        "Test active to earth and neutral to earth at the selected voltage.",
        "Record the lowest reading.",
      ], { instrument: "Insulation resistance tester.", connect: "Actives and neutral to earth, circuit isolated, loads disconnected.", safety: "Prove the circuit is dead. IR testing a live or electronic circuit damages gear and is dangerous.", acceptable: "At least 1 MΩ. Below 1 MΩ is flagged. Do not pass it without a defect note." }), { minOk: 1, photoEvidence: true }),
      pf("polarityPass", "Polarity", g("AS/NZS 3000:2018 Clause 8.3.5", [
        "Confirm actives and neutral are not swapped at each new termination and at the inverter AC.",
        "Single pole devices must be in the active.",
        "On a 3-phase inverter, confirm phase sequence as well as polarity.",
      ], { instrument: "Polarity tester or multimeter on a proved method. A socket tester is not enough for a new board.", safety: "Use the dead polarity method where you can (continuity of active and neutral back to the board) before energising.", acceptable: "Pass if every new connection has correct polarity." })),
      pf("circuitConnectionsPass", "Correct circuit connections", g("AS/NZS 3000:2018 Clause 8.3.6", [
        "Each active, neutral and earth lands on the right circuit.",
        "No borrowed neutrals. Neutrals of RCD-protected circuits go through the correct RCD.",
        "Inverter and backup neutrals follow the manufacturer, not a guessed MEN.",
      ], { acceptable: "Pass if the circuit you energise is the circuit you think it is." })),
      pf("activeContinuityPass", "Continuity of active conductors (including rings)", g("AS/NZS 3000:2018 Clause 8.3", [
        "If you installed or altered a ring, do the ring continuity tests (end-to-end r1, rn, r2 and cross checks).",
        "On a radial you altered, continuity of the active confirms the conductor is intact.",
        "N/A with reason if you did not install or alter a power circuit.",
      ], { instrument: "Low-resistance ohmmeter.", safety: "Circuit isolated.", acceptable: "Ring cross-connection readings consistent with the end-to-end figures." })),
      pf("phaseRotationGrid", "Phase rotation on the grid supply", g("AS/NZS 3000:2018 Clause 8.3.5", [
        "On a 3-phase supply, check rotation at the inverter AC isolator with a rotation meter.",
        "On single phase, record N/A and the reason single phase.",
      ], { instrument: "Phase rotation meter.", safety: "This test is live. Barriers, gloves if your procedure requires them, and no jewellery.", acceptable: "Correct rotation for the inverter. Single phase: N/A." })),
      {
        id: "zsMethod",
        label: "Earth fault-loop method",
        type: "select",
        required: true,
        allowNa: true,
        options: ["Measured earth fault-loop impedance", "Alternative method permitted by AS/NZS 3000"],
        guidance: g("AS/NZS 3000:2018 Clause 8.3.7", [
          "Prefer a measured Zs at the furthest point of each circuit you altered.",
          "Where the standard allows another method (for example RCD protection confirmed by test, with earth continuity already measured), select the alternative and say which method.",
        ], { instrument: "Loop impedance tester, no-trip where an RCD is in circuit.", acceptable: "Either a measured Zs within the disconnect time, or the alternative method the clause allows, recorded honestly." }),
      },
      num("zsOhms", "Earth fault-loop impedance Zs", "Ω", g("AS/NZS 3000:2018 Clause 8.3.7", [
        "Energise only when it is safe and the dead tests have passed.",
        "Measure Zs at the end of the circuit. No-trip test if a 30 mA RCD is upstream.",
        "If you used the alternative method and did not measure Zs, record N/A and name the method.",
      ], { instrument: "Earth fault-loop impedance tester.", connect: "At the furthest outlet or the inverter AC terminals, active to protective earth.", safety: "Live test. Confirm polarity first. Do not trip a client's essential supply without warning.", acceptable: "Low enough that the protective device disconnects in the required time. Compare with the device curve." }), { photoEvidence: true }),
      text("zsDevice", "Protective device for the Zs check", g("AS/NZS 3000:2018 Clause 8.3.7", ["Rating and type, for example 20 A C-curve MCB, or 30 mA RCD if that is the method."])),
      pf("zsResult", "Fault-loop or alternative protection check", g("AS/NZS 3000:2018 Clause 8.3.7", [
        "Pass if measured Zs gives the required disconnection time, or if the permitted alternative method was completed and recorded.",
        "Fail if Zs is too high or the earth path is open.",
      ], { acceptable: "Disconnection time meets AS/NZS 3000 for that circuit." })),
    ],
  },
  {
    id: "rcd",
    title: "RCD tests — normal supply",
    summary: "RCD operation on the grid supply for the circuits installed or altered.",
    standard: "AS/NZS 3000:2018 Clause 8.3.8",
    mandatory: true,
    fields: [
      {
        id: "rcdRating",
        label: "RCD rated residual current",
        type: "select",
        required: true,
        allowNa: true,
        options: ["10 mA", "30 mA", "100 mA", "300 mA"],
        guidance: g("AS/NZS 3000:2018 Clause 8.3.8", ["Read IΔn off the device you are about to test."], { instrument: "RCD tester.", acceptable: "The rating printed on the device." }),
      },
      {
        id: "rcdType",
        label: "RCD type",
        type: "select",
        required: true,
        allowNa: true,
        options: ["AC", "A", "F", "B"],
        guidance: g("AS/NZS 3000 · AS/NZS 4777.1", [
          "Read the type marking on the device.",
          "Inverter circuits usually need at least Type A. Use Type B where the inverter maker requires it.",
        ], { acceptable: "Type matches the manufacturer's requirement for the circuit." }),
      },
      num("rcdTripMs", "Trip time at rated IΔn", "ms", g("AS/NZS 3000:2018 Clause 8.3.8", [
        "Plug the RCD tester into a socket on that RCD, or use leads at the board if there is no socket.",
        "Test at 0° and 180° at 1× IΔn. Record the slower time.",
        "Also test 5× IΔn where your procedure requires it. The value stored here is the 1× IΔn time.",
      ], { instrument: "RCD tester set to the device IΔn.", connect: "On the load side of the RCD under test.", safety: "Live test. Warn the occupant. Reset clocks and the inverter afterwards.", acceptable: "General-type 30 mA devices: trip at 1× IΔn within 300 ms. A time over 300 ms is flagged. Confirm against the device standard if it is not a general 30 mA type." }), { maxOk: 300, photoEvidence: true }),
      num("rcdTripMa", "Trip current", "mA", g("AS/NZS 3000:2018 Clause 8.3.8", [
        "Ramp test. Record the current at which the device opens.",
      ], { instrument: "RCD tester, ramp.", acceptable: "Trips at or below IΔn and not so low that it is a nuisance. Must trip — a device that does not trip is a fail." })),
      pf("rcdButton", "RCD push-button test", g("AS/NZS 3000:2018 Clause 8.3.8", [
        "Press the test button on the device.",
        "It must open. Reset it.",
      ], { acceptable: "Device opens on the test button and resets." })),
      pf("rcdResult", "RCD operation result (normal supply)", g("AS/NZS 3000:2018 Clause 8.3.8", [
        "Pass only if the instrument test and the push-button both opened the device in time.",
      ], { acceptable: "Trips within the required time and the button works." })),
    ],
  },
  {
    id: "pv-strings",
    title: "PV string tests",
    summary: "One set of results per string. Polarity, Voc, current and DC insulation.",
    standard: "AS/NZS 5033 commissioning tests",
    mandatory: true,
    when: ["pv"],
    repeat: { countKey: "stringCount", min: 1, max: 12, label: "String" },
    fields: [
      pf("polarity", "String polarity", g("AS/NZS 5033", [
        "Before you close connectors onto the inverter, prove positive and negative are not reversed.",
        "A meter in DC volts across the string: positive lead on the positive conductor must read a positive voltage.",
      ], { instrument: "DC voltmeter, rated above the string Voc.", connect: "Across the string positive and negative at the inverter isolator, isolator open toward the inverter.", safety: "DC arcs. Do not break connectors under load. Covers on, leads fused if that is your procedure.", acceptable: "Polarity correct and voltage the expected sign." })),
      num("moduleCount", "Modules in this string", "", g("AS/NZS 5033", ["Count the modules on this string. Used with nameplate Voc to show the expected Voc."])),
      num("vocMeasured", "Voc measured", "V", g("AS/NZS 5033", [
        "String open circuit. DC isolator open or connectors not yet on the inverter, so you measure the string not the MPPT.",
        "Record Voc in daylight. Compare with the expected value.",
        "Correct for cell temperature when you know it. Cold strings read higher than STC.",
      ], { instrument: "DC voltmeter, CAT rating and voltage range above worst-case Voc.", connect: "Across the open string.", safety: "Leads and meter rated for the array Voc at the coldest site temperature, not just today's reading.", acceptable: "Within about 5% of the temperature-corrected expected Voc. A larger gap is flagged. Do not invent the expected value." }), { tolerancePercent: 5, expectedField: "vocExpected", photoEvidence: true }),
      num("vocExpected", "Voc expected", "V", g("AS/NZS 5033", [
        "Expected Voc is nameplate Voc × modules in the string, then corrected for cell temperature if you measured it.",
        "The app fills STC expected only when both the nameplate Voc and the module count are already recorded. Confirm it. It is not a measured value.",
      ], { instrument: "Calculation from the data plate.", acceptable: "Matches the plate times the module count, with temperature correction when you have a cell temperature." })),
      num("cellTempC", "Cell temperature used for Voc correction", "°C", g("AS/NZS 5033", [
        "Measure the back of a module if you are correcting Voc.",
        "N/A if you are comparing with STC only. Say so in the reason, and do not treat a cold-morning Voc as a fail against STC without thinking.",
      ], { instrument: "Temperature probe on the module backsheet.", acceptable: "A real measurement, or N/A if not taken." })),
      {
        id: "currentKind",
        label: "Current recorded as",
        type: "select",
        required: true,
        allowNa: true,
        options: ["Isc", "Operating current"],
        guidance: g("AS/NZS 5033", [
          "Isc is the short-circuit current of the open string, using a meter that can safely carry Isc.",
          "Operating current is the current while the inverter is producing. Either is acceptable if you say which.",
        ], { safety: "Do not use a meter as a shorting link unless it is rated for the string Isc. An arc at Isc is serious.", acceptable: "The reading matches the method you selected and is in the range of the nameplate for the irradiance." }),
      },
      num("iscMeasured", "Isc or operating current", "A", g("AS/NZS 5033", [
        "Record the number and make sure the method above matches how you took it.",
        "Isc close to nameplate means strong sun. A low operating current can be cloud, not a fault — say so if it is.",
      ], { instrument: "DC clamp meter around one string conductor, or an Isc-rated method.", connect: "Clamp a single conductor, not the whole twin.", safety: "Do not disconnect under load to get the clamp on.", acceptable: "Consistent with irradiance and the nameplate Isc or Imp." }), { photoEvidence: true }),
      num("iscExpected", "Isc expected (STC, from plate)", "A", g("AS/NZS 5033", ["Panel Isc from the data plate. Calculated by the app, not measured.", "A measured Isc should be at or below this in normal sun. Readings over 1.25 × plate Isc are flagged."], { instrument: "Calculation from the data plate." }), { required: false }),
      num("irPos", "Insulation resistance positive to earth", "MΩ", g("AS/NZS 5033", [
        "Array isolated from the inverter. Short or link the string positive and negative only if the test method you are using requires a combined test — otherwise test positive to earth with negative floating, as your 5033 method states.",
        "Use the test voltage selected below.",
        "Record positive to earth here.",
      ], { instrument: "Insulation tester rated for the array.", connect: "String positive to array earth.", safety: "Isolate the inverter first. PV cables stay energised from the modules — the IR tester adds its own voltage. Keep people clear.", acceptable: "At least 1 MΩ is the flag in this sheet. AS/NZS 5033 sets the method and the limit for the array voltage. The standard governs if they differ." }), { minOk: 1, photoEvidence: true }),
      num("irNeg", "Insulation resistance negative to earth", "MΩ", g("AS/NZS 5033", [
        "Same isolation as the positive test.",
        "Test string negative to array earth.",
      ], { instrument: "Insulation tester.", connect: "String negative to array earth.", safety: "Same as the positive test. Discharge the test voltage afterwards.", acceptable: "At least 1 MΩ is flagged as the screen. Follow AS/NZS 5033 for the formal limit." }), { minOk: 1 }),
      {
        id: "irVoltage",
        label: "DC insulation test voltage",
        type: "select",
        required: true,
        allowNa: true,
        options: ["250 V", "500 V", "1000 V"],
        guidance: g("AS/NZS 5033", [
          "Select the test voltage the standard requires for this array's maximum voltage.",
          "Do not use a voltage that exceeds what the modules and the standard allow.",
        ], { instrument: "Insulation tester.", acceptable: "The voltage required by AS/NZS 5033 for the array Voc." }),
      },
    ],
  },
  {
    id: "pv-array",
    title: "PV array, isolators and protection",
    summary: "Array voltage window, DC and AC isolators, string protection.",
    standard: "AS/NZS 5033 · AS/NZS 4777.1",
    mandatory: true,
    when: ["pv"],
    fields: [
      num("arrayKwp", "Array size (DC, STC)", "kWp", g("Data plates", ["Panel Pmax × panel quantity. Calculated by the app."], { instrument: "Calculation from the data plate." }), { required: false }),
      num("dcAcRatio", "DC:AC ratio", "", g("CEC guidelines · inverter datasheet", ["Array kWp ÷ inverter AC kW. Calculated by the app.", "Above 1.33 is flagged: check the inverter's allowed oversize and the STC (rebate) rules."], { acceptable: "Up to 1.33 for STC eligibility, and within the inverter's own limit." }), { required: false, maxOk: 1.33 }),
      num("vocColdMax", "Max string Voc at the coldest cell temperature", "V", g("AS/NZS 5033", ["Panel Voc × modules in the longest string × (1 + |β Voc| × (25 − coldest cell °C)). Calculated by the app.", "Must stay below the inverter maximum DC input voltage, and the cable and isolator ratings."], { instrument: "Calculation from the data plate." }), { required: false }),
      num("vmpHotMin", "Min string Vmp at the hottest cell temperature", "V", g("AS/NZS 5033 · inverter instructions", ["Panel Vmp × modules in the shortest string, corrected to the hottest cell temperature. Calculated by the app.", "Should stay above the MPPT minimum."], { instrument: "Calculation from the data plate." }), { required: false }),
      num("stringIscMax", "Max string Isc (1.25 × plate Isc)", "A", g("AS/NZS 5033", ["1.25 × panel Isc, per string. Calculated by the app.", "Must not exceed the inverter's max short-circuit current per MPPT."], { instrument: "Calculation from the data plate." }), { required: false }),
      pf("vocColdOk", "Array Voc at lowest expected temperature within equipment ratings", g("AS/NZS 5033", [
        "Calculate or confirm maximum array Voc at the lowest expected cell temperature.",
        "It must sit under the inverter maximum DC voltage and the cable and isolator voltage ratings.",
      ], { instrument: "Nameplate Voc, module temperature coefficient, site minimum temperature.", acceptable: "Worst-case Voc does not exceed the inverter, cable or isolator rating." })),
      pf("mpptWindowPass", "String voltage inside the inverter MPPT window", g("AS/NZS 5033 · inverter instructions", [
        "Compare Vmp × modules (hot and cold) with the inverter MPPT range.",
        "A string that falls out of the window in summer or winter is a fail.",
      ], { acceptable: "Operating voltage stays inside the MPPT window for the site temperatures." })),
      pf("dcIsolatorPass", "PV DC isolator operates, is rated and is labelled", g("AS/NZS 5033", [
        "Operate the DC isolator off and on. It must open the PV conductors.",
        "Rating at least the array voltage and current. Correct enclosure and orientation.",
        "Label is checked again on the signage step.",
      ], { safety: "Do not open a non-load-break device under load. Turn the inverter off first if the device requires it.", acceptable: "Isolator operates, is the right rating, and switches the PV conductors." }), { photoEvidence: true }),
      pf("acIsolatorPass", "Inverter AC isolator operates and is labelled", g("AS/NZS 4777.1", [
        "Operate the AC isolator next to the inverter.",
        "It isolates the inverter from the AC supply or the backup output as designed.",
      ], { acceptable: "Isolator operates and is identified as the inverter AC isolator." })),
      pf("stringProtectionPass", "String overcurrent protection", g("AS/NZS 5033", [
        "Where more than two strings are in parallel, confirm string fuses or equivalent protection are fitted and rated.",
        "N/A with reason if the array does not require string overcurrent protection.",
      ], { acceptable: "Protection fitted and rated where 5033 requires it, otherwise N/A with the reason." })),
      pf("arrayBondPass", "Array earthing and equipotential bonding complete", g("AS/NZS 5033", [
        "Confirm the earth conductor size and that frames, rails and the isolator earth are bonded.",
        "The ohms reading is in the earthing section. This is the visual and functional check.",
      ], { acceptable: "Bonding complete for the array as installed." })),
    ],
  },
  {
    id: "inverter",
    title: "Inverter commissioning",
    summary: "Grid protection, export limit, firmware and monitoring.",
    standard: "AS/NZS 4777.1 · AS/NZS 4777.2 · Western Power",
    mandatory: true,
    fields: [
      text("firmware", "Firmware version", g("AS/NZS 4777.2", ["Read the firmware from the inverter screen or the commissioning app. Do not guess from a brochure."])),
      pf("monitoringPass", "Monitoring online", g("AS/NZS 4777.1", [
        "Confirm the inverter is reporting on the manufacturer's portal or the client's app.",
        "N/A only if the job scope has no monitoring, and say so.",
      ], { acceptable: "Live data visible, not just a Wi-Fi password written down." })),
      {
        id: "region",
        label: "AS/NZS 4777.2 grid-protection region",
        type: "select",
        required: true,
        allowNa: true,
        options: ["Australia A", "Australia B", "Australia C", "New Zealand"],
        photoEvidence: true,
        hint: "Western Power's SWIS connection requirements use Australia A. Horizon Power and other WA networks can differ — confirm the approval.",
        guidance: g("AS/NZS 4777.2:2020 · Western Power", [
          "Open the inverter grid-protection menu.",
          "Confirm the region matches the network approval. For Western Power's SWIS that is Australia A unless the approval says otherwise.",
          "Photograph the settings screen.",
        ], { instrument: "Inverter display or commissioning app.", acceptable: "Region matches the connection approval. SWIS default to check: Australia A." }),
      },
      pf("voltVArPass", "Volt-VAr enabled to the regional setting", g("AS/NZS 4777.2", [
        "Confirm volt-VAr is on and matches the selected region. Do not leave a factory overseas profile.",
      ], { acceptable: "Regional volt-VAr curve active." })),
      pf("voltWattPass", "Volt-Watt enabled to the regional setting", g("AS/NZS 4777.2", [
        "Confirm volt-watt is on and matches the selected region.",
      ], { acceptable: "Regional volt-watt curve active." })),
      num("exportApprovedKw", "Approved export limit", "kW", g("Western Power / network approval", [
        "Read the export limit on the connection approval or the job notes.",
        "N/A with reason if the approval is not on the job yet — do not invent a number.",
      ], { acceptable: "The figure on the approval, or N/A if you do not have it." })),
      num("exportSetKw", "Export limit programmed", "kW", g("AS/NZS 4777.2 · network approval", [
        "Read the export limit actually set in the inverter.",
        "It must match the approval. Zero export is a real setting — record 0, do not leave it blank.",
      ], { instrument: "Inverter commissioning menu.", acceptable: "Matches the approved export limit." }), { photoEvidence: true }),
      pf("reconnectDelayPass", "Reconnect delay matches the regional setting", g("AS/NZS 4777.2", [
        "Confirm the automatic reconnect delay on the settings screen. You do not have to time a full reconnect if the setting is verified.",
      ], { acceptable: "Delay matches AS/NZS 4777.2 for the selected region." })),
      pf("drmPass", "Demand response (DRM0) or export control", g("AS/NZS 4777.2 · network approval", [
        "Where the approval or the inverter requires DRM0 or a demand-response device, confirm it is wired and enabled.",
        "N/A with reason if this connection does not require it.",
      ], { acceptable: "Fitted and tested where required, otherwise N/A with the reason." })),
    ],
  },
  {
    id: "battery",
    title: "Battery commissioning",
    summary: "AS/NZS 5139 location, clearances, ventilation, BMS and state of charge.",
    standard: "AS/NZS 5139:2019",
    mandatory: true,
    when: ["battery"],
    fields: [
      {
        id: "batteryLocation",
        label: "Battery location",
        type: "select",
        required: true,
        allowNa: true,
        options: ["Garage", "External wall", "Dedicated room", "Other"],
        guidance: g("AS/NZS 5139:2019", ["Record where the battery is. The location check below is the pass/fail against the standard and the maker."]),
      },
      text("chemistry", "Battery chemistry", g("AS/NZS 5139", ["As printed on the plate, for example LiFePO4. It belongs on the battery sign."])),
      pf("locationPass", "Location permitted by AS/NZS 5139 and the manufacturer", g("AS/NZS 5139:2019", [
        "Check the hazard classification and the restricted locations: habitable rooms, exits, and the zones the standard and the maker prohibit.",
        "Pre-assembled battery systems still have location rules. Follow the data sheet, not a default.",
      ], { acceptable: "The installed position is one the standard and the manufacturer both allow." })),
      pf("clearancesPass", "Clearances", g("AS/NZS 5139:2019", [
        "Measure the gaps the manufacturer requires: sides, top, doors, and distance from openings or ignition sources.",
        "A crowded shelf that blocks the stated clearance is a fail.",
      ], { instrument: "Tape measure.", acceptable: "All stated clearances met." })),
      pf("ventilationPass", "Ventilation", g("AS/NZS 5139:2019", [
        "Confirm ventilation the manufacturer requires. Do not cover grilles.",
        "For chemistries that need a ventilation calculation, confirm it was done. N/A is not a substitute for a blocked vent.",
      ], { acceptable: "Ventilation matches the installation manual." })),
      pf("barriersPass", "Barriers and impact protection", g("AS/NZS 5139:2019", [
        "Where the battery can be hit by a vehicle or stored goods, confirm a bollard or barrier.",
        "N/A with reason only if the location does not require one.",
      ], { acceptable: "Protection in place where the standard or the manual requires it." })),
      pf("bmsPass", "BMS communications OK", g("AS/NZS 5139 · manufacturer", [
        "On the inverter or battery screen, confirm the BMS is talking: no comms fault, modules reporting.",
      ], { acceptable: "BMS online, module count correct, no fault." })),
      pf("batteryIsolatorPass", "Battery isolator operates and is identified", g("AS/NZS 5139", [
        "Operate the battery isolator. It must isolate the battery from the PCE.",
        "The label is checked on the signage step.",
      ], { safety: "Follow the shutdown order in the manual. Do not pull live battery plugs.", acceptable: "Isolator opens the battery circuit and can be identified." })),
      num("socPercent", "State of charge", "%", g("AS/NZS 5139 · manufacturer", [
        "Read SOC from the battery or the inverter screen at handover.",
      ], { instrument: "Battery or inverter display.", acceptable: "A displayed SOC, 0 to 100." }), { minOk: 0, maxOk: 100, photoEvidence: true }),
      num("batteryDcVoltageMeasured", "Battery DC voltage measured", "V", g("AS/NZS 5139 · manufacturer", ["Measure at the battery isolator or read from the BMS.", "Compared with the battery's operating voltage range from the plate."], { instrument: "DC voltmeter or the BMS display.", acceptable: "Inside the operating voltage range on the plate or datasheet." }), { required: false }),
      pf("docsHandedPass", "Shutdown procedure and manuals left with the client", g("AS/NZS 5139 · AS/NZS 5033 · AS/NZS 4777.1", [
        "Leave the shutdown procedure and the operating manuals. Show the client how to shut the system down.",
      ], { acceptable: "Documents on site and the client shown the shutdown." })),
    ],
  },
  {
    id: "alternative",
    title: "Alternative supply",
    summary: "Tests on the inverter and battery supply as well as the grid. Backup items can be N/A only with a reason when there is no backup mode.",
    standard: "AS/NZS 3000 Section 7.3 and Section 8 · AS/NZS 4777.1 · AS/NZS 5139",
    mandatory: true,
    fields: [
      pf("altMainSwitchPass", "Main switch for the inverter / battery supply present and labelled", g("AS/NZS 4777.1 · AS/NZS 3000", [
        "At the main switchboard, identify the main switch for the normal supply and the main switch for the inverter supply.",
        "Where a separate battery or alternative-supply main switch is required, it is there too.",
        "Labels are checked in detail on the signage step. This item is: the switches exist and a person can tell them apart.",
      ], { acceptable: "Each supply has an identified main switch." })),
      pf("altIsolationPass", "Isolation of every supply source verified", g("AS/NZS 3000 Section 7.3 · Clause 2.3.2", [
        "Open each source in turn: grid main switch, inverter AC isolator, PV DC isolator, battery isolator.",
        "Prove the conductors you expect to be dead are dead.",
      ], { instrument: "Voltage tester proved before and after on a known live source.", safety: "More than one source. Opening the grid switch does not kill the inverter, the roof or the battery.", acceptable: "Every source can be isolated and was proved." })),
      pf("antiIslandPass", "Anti-islanding — inverter disconnects on loss of grid", g("AS/NZS 4777.2 · AS/NZS 4777.1", [
        "With the inverter producing, open the grid supply to the inverter only (the upstream main switch or the test method in the manual).",
        "The inverter must stop producing into the grid. It must not hold the grid side up.",
        "Time how long until output ceases. Record that time in the next field.",
        "Restore the grid and confirm it reconnects only after the set delay.",
      ], { instrument: "AC voltmeter or the inverter's own grid-loss indication, and a stopwatch.", safety: "Agree the moment with the occupant. Do not leave the site islanded. Backup circuits may still be live from the battery — that is a different test.", acceptable: "Inverter ceases to energise the grid. Disconnect within 2 seconds." })),
      num("antiIslandMs", "Anti-islanding disconnect time", "ms", g("AS/NZS 4777.2", [
        "Time from opening the grid switch to the inverter ceasing to energise the grid connection.",
        "A phone stopwatch in milliseconds is enough if you do not have a recorder. Say so in a note if the timing is approximate.",
      ], { instrument: "Stopwatch or inverter event log.", acceptable: "Not more than 2000 ms. Longer is flagged." }), { maxOk: 2000, photoEvidence: true }),
      pf("noBackfeedPass", "No backfeed or parallel path onto the grid while the grid is isolated", g("AS/NZS 3000 Section 7.3 · AS/NZS 4777.1", [
        "Grid isolator open and proved. Measure on the grid side of that isolator.",
        "There must be no voltage being pushed back from the inverter or backup circuits.",
        "Backup circuits may be live on their own board. They must not be tied to the isolated grid.",
      ], { instrument: "AC voltmeter on the line side of the open grid isolator.", safety: "Treat both sides as live until proved. Backup can still be up.", acceptable: "Grid side is dead while the grid isolator is open. No parallel jumper, no borrowed active." })),
      pf("switchoverPass", "Changeover / backup switching operates", g("AS/NZS 4777.1 · AS/NZS 5139 · manufacturer", [
        "Force a grid loss the way the manufacturer describes.",
        "Backup circuits transfer and stay supplied. Grid-side circuits go dead.",
        "When the grid returns, the system leaves backup without a second MEN left in place.",
        "N/A with reason if this product has no backup output.",
      ], { acceptable: "Backup circuits transfer as designed and return correctly." })),
      num("switchoverMs", "Switchover time", "ms", g("Manufacturer · AS/NZS 4777.1", [
        "Time from grid loss to backup circuits being supplied.",
        "Use the inverter event log if it records transfer time. Otherwise a stopwatch.",
        "N/A if there is no backup mode.",
      ], { instrument: "Inverter log or stopwatch.", acceptable: "Transfers. A time over 2 s is flagged so you compare it with the manual. There is no single number in the wiring rules for every product." }), { maxOk: 2000 }),
      pf("menIslandPass", "MEN / neutral-earth arrangement correct in backup (islanded) mode", g("AS/NZS 3000 Section 5.3 and 7.3 · manufacturer", [
        "Read the manufacturer's islanded MEN diagram before you test.",
        "In backup, confirm the neutral-earth bond is the one the manual requires (some inverters close an internal N-E bond only while islanded).",
        "When the grid returns, that bond must release if the design says it should.",
        "N/A with reason only if there is no islanded mode.",
      ], { instrument: "Manufacturer diagram, continuity or voltage checks as the manual specifies.", safety: "Do not add a MEN link to 'fix' a reading. You will create a parallel MEN.", acceptable: "Island arrangement matches the manual and AS/NZS 3000. No improvised link." })),
      pf("noParallelMen", "No parallel MEN", g("AS/NZS 3000 Section 5.3 and 7.3 · AS/NZS 4777.1 · AS/NZS 5139", [
        "Find the installation MEN at the main switchboard. There is one.",
        "With the grid connected and the inverter in parallel mode, confirm the inverter, backup board and battery have not added a second N-E bond.",
        "Then run backup mode. If the maker closes an N-E bond only while islanded, confirm it is not still in parallel with the grid MEN.",
        "Check both states. A bond that is correct while islanded and still closed when the grid returns is a fail.",
        "Write what you saw in the note. A note is required on Pass and on Fail.",
      ], { instrument: "Visual inspection of links, plus continuity between neutral and earth as the manual directs.", connect: "Do not leave your leads as a bond.", safety: "Opening the real MEN on a live installation is not the test. Look and measure the way the manual says.", acceptable: "One MEN arrangement in each mode. No second or parallel MEN from the inverter, battery or backup board." }), { allowNa: false, noteRequired: true }),
      num("neutralContinuityOhms", "Neutral continuity", "Ω", g("AS/NZS 3000 Clause 8.3 · alternative supply", [
        "This is the neutral of the backup circuits, from the backup neutral bar back to the source neutral (the inverter backup output).",
        "Isolate as the dead-test method requires. Null the leads.",
        "Measure and record ohms.",
        "If there is no backup neutral, N/A with that reason. Do not type zero.",
      ], { instrument: "Low-resistance ohmmeter. Null the leads.", connect: "Backup neutral bar to the inverter backup neutral terminal.", safety: "Proved dead. Do not continuity-test a neutral you have not isolated.", acceptable: "A low value consistent with the conductor. Flag over 0.5 Ω until length and size are checked." }), { maxOk: 0.5 }),
      pf("neutralContinuityResult", "Neutral continuity result", g("AS/NZS 3000 Clause 8.3", [
        "Pass if the ohms reading is consistent with the neutral conductor and the path is continuous.",
        "Fail if the neutral is open, high, or shared with another circuit it should not be.",
      ], { acceptable: "Continuous neutral back to the source, no borrowed neutral." })),
      num("menContinuityOhms", "MEN continuity", "Ω", g("AS/NZS 3000 Section 5.3 · alternative supply", [
        "Measure the MEN link itself: main neutral bar to main earth bar, across the MEN connection.",
        "In backup mode, if the manufacturer specifies a separate islanded bond, measure that bond too and write which reading this is in the note.",
        "You are confirming the link that should exist. You are not installing a second one.",
      ], { instrument: "Low-resistance ohmmeter. Null the leads.", connect: "Across the MEN link (neutral bar to earth bar at the MEN).", safety: "Do not disconnect the MEN on a live supply to measure it. Measure across it.", acceptable: "Very low resistance, typically under 0.5 Ω. An open MEN is a fail." }), { maxOk: 0.5, photoEvidence: true }),
      pf("menContinuityResult", "MEN continuity result", g("AS/NZS 3000 Section 5.3", [
        "Pass if the required MEN link is continuous and no extra link is present.",
        "This result sits beside the ohms reading. Record both.",
      ], { acceptable: "The required link is intact. No parallel MEN." })),
      num("backupRcdTripMs", "Backup RCD trip time at rated IΔn", "ms", g("AS/NZS 3000:2018 Clause 8.3.8", [
        "Run the system in backup. Test the RCD that protects the backup circuits while those circuits are supplied by the alternative supply, not by the grid.",
        "1× IΔn, both halves of the cycle if your tester does. Record the slower time.",
        "N/A if there is no backup RCD or no backup mode, with the reason.",
      ], { instrument: "RCD tester, system in backup.", safety: "The backup supply is live. Grid may be isolated. Tell the occupant.", acceptable: "Trips within 300 ms at 1× IΔn for a general 30 mA device. Over 300 ms is flagged." }), { maxOk: 300 }),
      pf("backupRcdButton", "Backup RCD push-button test while on alternative supply", g("AS/NZS 3000:2018 Clause 8.3.8", [
        "While the backup circuits are supplied by the inverter or battery, press the RCD test button.",
        "It must open the backup circuit.",
      ], { acceptable: "Button opens the device in backup mode." })),
      pf("backupRcdResult", "RCD operation on backup circuits", g("AS/NZS 3000:2018 Clause 8.3.8", [
        "Pass only if the backup-circuit RCD was tested while the alternative supply was the source, and it tripped in time.",
      ], { acceptable: "RCD works on the alternative supply, not only when the grid is up." })),
      pf("backupPolarity", "Polarity on backup circuits in islanded mode", g("AS/NZS 3000:2018 Clause 8.3.5", [
        "With the system islanded, confirm active and neutral on the backup circuits.",
        "A reversed backup neutral is a common hybrid-inverter fault. Check it.",
      ], { instrument: "Voltage tester or the dead method before re-energising, then a live confirm.", safety: "Backup is live during a live confirm. Know which board you are on.", acceptable: "Active and neutral correct on every backup circuit." })),
      pf("backupPhaseRotation", "Phase rotation on backup circuits in islanded mode", g("AS/NZS 3000:2018 Clause 8.3.5", [
        "Three phase only. With the system islanded, check rotation on the backup output.",
        "Single phase: N/A, reason single phase.",
      ], { instrument: "Phase rotation meter.", safety: "Live test on the backup supply.", acceptable: "Rotation correct for the loads, or N/A on single phase." })),
      num("backupZsOhms", "Earth fault-loop impedance on backup circuits", "Ω", g("AS/NZS 3000:2018 Clause 8.3.7", [
        "In islanded mode, measure Zs on a backup circuit, or carry out the protection test the standard and the manufacturer allow.",
        "The source impedance in backup is not the grid. A grid Zs reading does not count for this item.",
        "N/A with reason if there is no backup mode.",
      ], { instrument: "Loop tester while the alternative supply is the source, or the manufacturer's protection test.", safety: "Live test. Backup supply only.", acceptable: "Protection still disconnects in the required time while islanded." })),
      pf("backupZsResult", "Backup fault-loop or protection operation", g("AS/NZS 3000:2018 Clause 8.3.7", [
        "Pass if the backup protective device operates under the test you did.",
        "Fail if a fault on a backup circuit would not disconnect.",
      ], { acceptable: "Protection operates on the alternative supply." })),
      pf("backupConnections", "Correct circuit connections on the backup board", g("AS/NZS 3000:2018 Clause 8.3.6", [
        "Each backup circuit is the circuit that should be on backup. Neutrals are on the backup neutral, not borrowed from the grid side.",
        "Essential and non-essential loads are on the right side of the changeover.",
      ], { acceptable: "Backup board wiring matches the design. No grid-side load fed from the backup output." })),
      pf("gridSettingsPass", "Grid-protection settings verified", g("AS/NZS 4777.2 · Western Power", [
        "Confirm the region, voltage and frequency limits, volt-var, volt-watt and export limit against the approval.",
        "The individual settings are also in the inverter section. This item is the alternative-supply confirmation that those settings were verified, with a photo of the screen.",
      ], { acceptable: "Settings match AS/NZS 4777.2 for the region and the Western Power (or other network) approval." }), { photoEvidence: true }),
    ],
  },
  {
    id: "cables",
    title: "Cable sizing and protection",
    summary: "Sizes and the devices that protect them.",
    standard: "AS/NZS 3000 · AS/NZS 5033",
    mandatory: true,
    fields: [
      num("dcCableMm2", "PV DC cable size", "mm²", g("AS/NZS 5033 · AS/NZS 3000", [
        "Read the cable marking. Record the CSA of the PV string cable.",
        "N/A with reason on a battery-only job with no PV cable.",
      ], { acceptable: "CSA and voltage rating suit the array current, voltage and installation method." }), { when: ["pv"] }),
      text("dcCableVoltage", "PV DC cable voltage rating", g("AS/NZS 5033", ["From the cable sheath, for example 1.5 kV DC. Must exceed worst-case array Voc."]), { when: ["pv"] }),
      num("dcProtectionA", "DC overcurrent protection", "A", g("AS/NZS 5033", [
        "Fuse or breaker rating protecting the DC cable, where fitted.",
        "N/A with reason if string overcurrent protection is not required.",
      ], { acceptable: "Rating protects the cable and matches 5033 string-protection rules where they apply." }), { when: ["pv"] }),
      num("acCableMm2", "AC cable size", "mm²", g("AS/NZS 3000", [
        "CSA of the inverter AC cable, or the battery-inverter AC cable.",
      ], { acceptable: "CSA suits the current and the installation method, including voltage drop." })),
      num("acBreakerA", "AC protective device rating", "A", g("AS/NZS 3000 · AS/NZS 4777.1", [
        "Breaker or fuse protecting that AC cable.",
        "It must be within the inverter manufacturer's specified breaker size and must protect the cable.",
      ], { acceptable: "Protects the cable and matches the inverter instructions." })),
      pf("cableProtectionPass", "Cables protected and supported", g("AS/NZS 3000 · AS/NZS 5033", [
        "Conduit, covers, saddles, segregation of DC from AC, and no cables lying on the roof unprotected.",
      ], { acceptable: "Wiring method matches the standards for the route." })),
    ],
  },
  {
    id: "completion",
    title: "Result, defects and signature",
    summary: "The sheet cannot be saved to ServiceM8 until the mandatory items above are recorded and this section is signed.",
    standard: "Record of verification",
    mandatory: true,
    fields: [
      pf("overallResult", "Overall result", g("Record", [
        "Pass only if every required test is Pass or a justified N/A, and no reading is left outside the flagged limits without a comment.",
        "Fail if any test failed or you are leaving a defect.",
      ], { acceptable: "Pass or Fail. N/A is not available for the overall result." }), { allowNa: false }),
      text("defects", "Defects and comments", g("Record", [
        "List any fail, any out-of-range reading you are leaving, and the rectification.",
        "If everything passed and nothing is flagged, write None.",
      ]), { type: "textarea", allowNa: false }),
      text("comments", "Other comments", g("Record", ["Anything the next electrician or the inspector needs. Optional."]), { type: "textarea", required: false, allowNa: false }),
      {
        id: "signature",
        label: "Electrician signature",
        type: "signature",
        required: true,
        allowNa: false,
        guidance: g("Record", ["Sign on the screen. This is the person whose licence number is on the sheet."], { acceptable: "Signed by the testing electrician." }),
      },
    ],
  },
];

const sticker = (id, name, wording, where, clause, extra = {}) => ({
  id,
  name,
  wording,
  where,
  clause,
  tone: extra.tone || "danger",
  ...extra,
});

const signage = {
  intro:
    "Photograph each area. The check compares the photos with this list. Tick-by-tick sticker photos are not required. Open the list to see the wording, where it goes, and the clause.",
  sections: [
    {
      id: "inverter",
      title: "Inverter stickers",
      where: "At the inverter, the inverter AC isolator, the PV DC isolator, and the rooftop isolator if one is fitted.",
      sampleAttachmentId: "att-inv-labels",
      stickers: [
        sticker("inverter-ac-isolator", "Inverter AC isolator", "INVERTER AC ISOLATOR", "On the AC isolator at the inverter.", "AS/NZS 4777.1"),
        sticker("pv-dc-isolator", "PV array DC isolator", "PV ARRAY DC ISOLATOR — DO NOT OPEN UNDER LOAD", "On each PV DC isolator at the inverter. Use the load-break warning where the device is not rated to break load.", "AS/NZS 5033:2021", { when: ["pv"] }),
        sticker("rooftop-dc-isolator", "Rooftop PV DC isolator", "PV ARRAY DC ISOLATOR", "On the rooftop isolator adjacent to the array, where one is installed.", "AS/NZS 5033:2021", { when: ["pv"] }),
        sticker("shutdown-inverter", "Shutdown procedure", "SHUTDOWN PROCEDURE", "At the inverter, where the person shutting down will see the order: inverter, AC isolator, DC isolator, battery isolator.", "AS/NZS 5033 · AS/NZS 4777.1 · AS/NZS 5139"),
        sticker("inverter-id", "Inverter identification", "SOLAR PV INVERTER", "On or immediately next to the inverter, so it is identified as generation equipment.", "AS/NZS 4777.1"),
      ],
    },
    {
      id: "battery",
      title: "Battery stickers",
      where: "On the battery, the battery isolator, and the approach to the battery.",
      when: ["battery"],
      sampleAttachmentId: "att-bat-labels",
      stickers: [
        sticker("battery-system", "Battery system sign", "BATTERY ENERGY STORAGE SYSTEM", "On the battery. Include chemistry and nominal voltage where AS/NZS 5139 requires them.", "AS/NZS 5139:2019"),
        sticker("battery-isolator", "Battery isolator", "BATTERY ISOLATOR", "On the battery isolator.", "AS/NZS 5139:2019"),
        sticker("shutdown-battery", "Shutdown procedure including the battery", "SHUTDOWN PROCEDURE", "At the battery, including how to isolate the battery.", "AS/NZS 5139:2019"),
        sticker("battery-hazard", "Restricted access / hazard sign", "RESTRICTED ACCESS — BATTERY SYSTEM", "At the battery location where the hazard classification requires a warning.", "AS/NZS 5139:2019"),
        sticker("backup-circuits", "Backup circuit labels", "BACKUP SUPPLY", "On the backup board or on each backup circuit breaker.", "AS/NZS 3000 · AS/NZS 4777.1 · AS/NZS 5139"),
      ],
    },
    {
      id: "switchboard",
      title: "Switchboard stickers",
      where: "Main switchboard, meter box, distribution boards and the backup board.",
      sampleAttachmentId: "att-sw-labels",
      stickers: [
        sticker("multi-msb", "Multiple / alternative supply warning", "WARNING: MULTIPLE SUPPLIES — ISOLATE ALL SUPPLIES BEFORE WORKING ON THIS SWITCHBOARD", "Main switchboard.", "AS/NZS 4777.1 · AS/NZS 3000"),
        sticker("multi-meter", "Multiple supply warning at the meter", "WARNING: MULTIPLE SUPPLIES — ALTERNATIVE SUPPLY", "Meter box or metering position, where Western Power and AS/NZS 4777.1 require it.", "AS/NZS 4777.1 · Western Power"),
        sticker("ms-normal", "Main switch — normal supply", "MAIN SWITCH (NORMAL SUPPLY)", "On the main switch for the grid supply.", "AS/NZS 3000 · AS/NZS 4777.1"),
        sticker("ms-inverter", "Main switch — inverter supply", "MAIN SWITCH (INVERTER SUPPLY)", "On the main switch for the inverter supply.", "AS/NZS 4777.1"),
        sticker("ms-battery", "Main switch — battery / alternative supply", "MAIN SWITCH (BATTERY SUPPLY)", "On the battery or alternative-supply main switch, where that switch is separate.", "AS/NZS 4777.1 · AS/NZS 5139", { when: ["battery"] }),
        sticker("shutdown-msb", "Shutdown procedure", "SHUTDOWN PROCEDURE", "Displayed at the main switchboard.", "AS/NZS 5033 · AS/NZS 4777.1 · AS/NZS 5139"),
        sticker("emergency-services", "Emergency services information", "PV AND BATTERY EMERGENCY INFORMATION", "At the main switchboard or meter. State DC voltage and where the isolators are, as AS/NZS 5033 requires for emergency services.", "AS/NZS 5033:2021"),
        sticker("dc-cable", "DC cable identification", "SOLAR DC", "Along PV DC conduits and cable runs where the cable is not obvious.", "AS/NZS 5033:2021", { when: ["pv"], tone: "info" }),
        sticker("backup-board", "Backup circuit labels", "BACKUP CIRCUIT", "On backup circuits at the distribution board or backup board.", "AS/NZS 3000 · AS/NZS 4777.1"),
      ],
    },
  ],
};

const mockOverrides = {
  inverter: {
    summary: "Sample inverter photos: the required labels are the right signs, in the right place, and legible.",
    items: {},
  },
  battery: {
    summary: "Sample battery photos: the battery isolator label is damaged and cannot be read. The other battery signs match.",
    items: {
      "battery-isolator": {
        status: "illegible",
        reason: "A label is on the battery isolator but the wording is scuffed and cannot be read as BATTERY ISOLATOR.",
      },
    },
  },
  switchboard: {
    summary: "Sample switchboard photos: the shutdown procedure is not there, and the emergency-services sign does not state voltage or isolator locations.",
    items: {
      "shutdown-msb": {
        status: "missing",
        reason: "No shutdown procedure is visible on the main switchboard in these photos.",
      },
      "emergency-services": {
        status: "wrong",
        reason: "A PV sign is on the meter box but it does not state the DC voltage or where the isolators are.",
      },
      "rooftop-dc-isolator": {
        status: "not_visible",
        reason: "These photos do not show the roof. Confirm the rooftop isolator label separately if one is fitted.",
      },
    },
  },
};

function applicableStickers(section) {
  return section.stickers;
}

const signageMock = {};
for (const section of signage.sections) {
  const over = mockOverrides[section.id] || { summary: "", items: {} };
  const items = section.stickers.map((st) => {
    const custom = over.items[st.id];
    if (custom) return { id: st.id, status: custom.status, reason: custom.reason };
    return {
      id: st.id,
      status: "present",
      reason: `Visible and legible. Wording matches “${st.wording}”. Location: ${st.where}`,
    };
  });
  const bad = items.some((item) => item.status !== "present");
  signageMock[section.id] = {
    overall: bad ? "needs_attention" : "correct",
    summary: over.summary,
    items,
  };
}

const plates = [
  {
    id: "inverter",
    title: "Inverter data plate",
    prompt: "Photograph the inverter nameplate so make, model, serial, kW and phase count can be read. One photo is enough if the whole plate is sharp. Add another if the serial is on a second label.",
    sampleAttachmentId: "att-inv-plate",
  },
  {
    id: "battery",
    title: "Battery data plate",
    prompt: "Photograph the battery nameplate: make, model, serial, kWh and nominal voltage.",
    when: ["battery"],
    sampleAttachmentId: "att-bat-plate",
  },
  {
    id: "panel",
    title: "Panel data plate",
    prompt: "Photograph one module data plate: make, model, Wp, Voc, Isc, Vmp and Imp.",
    when: ["pv"],
    sampleAttachmentId: "att-pan-plate",
  },
];

const templates = [
  {
    id: "solar",
    name: "Solar only",
    short: "PV array and inverter. No battery.",
    features: ["pv"],
    sectionIds: ["site", "system", "visual", "earthing", "ac-tests", "rcd", "pv-strings", "pv-array", "inverter", "alternative", "cables", "completion"],
  },
  {
    id: "battery",
    name: "Battery only",
    short: "Battery and backup supply. No PV array.",
    features: ["battery"],
    sectionIds: ["site", "system", "visual", "earthing", "ac-tests", "rcd", "inverter", "battery", "alternative", "cables", "completion"],
  },
  {
    id: "solar-battery",
    name: "Solar + Battery",
    short: "PV array, hybrid inverter and battery.",
    features: ["pv", "battery"],
    sectionIds: ["site", "system", "visual", "earthing", "ac-tests", "rcd", "pv-strings", "pv-array", "inverter", "battery", "alternative", "cables", "completion"],
  },
];

const dir = "config/templates";
writeFileSync(`${dir}/sections.json`, JSON.stringify(sections, null, 2));
writeFileSync(`${dir}/templates.json`, JSON.stringify(templates, null, 2));
writeFileSync(`${dir}/signage.json`, JSON.stringify(signage, null, 2));
writeFileSync(`${dir}/signage-mock.json`, JSON.stringify(signageMock, null, 2));
writeFileSync(`${dir}/plates.json`, JSON.stringify(plates, null, 2));
console.log("wrote templates", sections.length, "sections");
