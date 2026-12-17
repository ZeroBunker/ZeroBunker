// Romanian (default). Copy marked "design" is verbatim from /design/*.dc.html;
// the rest covers states the design does not show, in the same voice.
import type { AppMessages } from "../types";

const ro: AppMessages<"ro"> = {
  common: {
    eyebrow: "ZeroBunker · Zero Knowledge Cold Storage", // design
    cancel: "Renunță", // design
    close: "Închide",
    back: "Înapoi",
    retry: "Încearcă din nou",
    loading: "Se încarcă…",
    save: "Salvează",
    errorGeneric: "Ceva n-a mers. Încearcă din nou.",
    errorNetwork: "Nu ne putem conecta la server. Verifică legătura la internet.",
    from: "din", // design ("din 1 TB")
    days_one: "{{count}} zi",
    days_few: "{{count}} zile", // design ("7 zile")
    days_other: "{{count}} de zile",
    copies_one: "{{count}} copie",
    copies_few: "{{count}} copii",
    copies_other: "{{count}} de copii",
    num2: "două",
    num3: "trei",
  },
  nav: {
    vaults: "Seifurile mele", // design
    newVault: "Seif nou", // design
    restore: "Recuperează date", // design
    accountLabel: "Contul meu: {{name}}", // design
    modeLabel: "Ce vrei să faci",
    modeClient: "Client",
    modeProvider: "Furnizor",
  },
  adminAccount: {
    notice:
      "Acesta este un cont de administrator al platformei. Administrarea platformei se face din aplicația separată ZeroBunker Admin.",
    signOut: "Ieși din cont",
  },
  login: {
    title: "Intră în cont", // design
    subtitle: "Seifurile și arhivele tale te așteaptă.", // design
    email: "E-mail", // design
    password: "Parolă", // design
    forgot: "Am uitat parola", // design
    remember: "Ține-mă logat pe acest calculator", // design
    submit: "Intră în cont", // design
    noAccount: "Nu ai cont?", // design
    create: "Creează unul", // design
    invalid: "E-mailul sau parola nu sunt corecte.",
    accountDeleted: "Contul a fost șters. Ți-am trimis o confirmare pe e-mail; după aceea nu mai păstrăm adresa.",
  },
  register: {
    title: "Creează-ți contul", // design
    subtitle: "Aceeași aplicație pentru toți. Ce alegi aici decide ce opțiuni vezi după ce intri.",
    name: "Nume", // design
    email: "E-mail", // design
    password: "Parolă", // design
    passwordHint: "Cel puțin 10 caractere.", // design
    terms: "Sunt de acord cu <terms>termenii serviciului</terms> și cu <privacy>politica de confidențialitate</privacy>.", // design
    submit: "Creează contul", // design
    haveAccount: "Ai deja cont?", // design
    login: "Intră în cont", // design
    tooShort: "Parola trebuie să aibă cel puțin 10 caractere.",
    mustAccept: "Trebuie să fii de acord cu termenii ca să continui.",
    taken: "Există deja un cont cu acest e-mail.",
    roleQ: "Cum folosești ZeroBunker?",
    role_client: "Păstrez date",
    role_clientNote: "Închiriez spațiu, încarc, sigilez",
    role_provider: "Ofer stocare",
    role_providerNote: "Găzduiesc casete și încasez",
    publicName: "Nume public",
    publicNamePh: "cum te văd clienții",
    country: "Țara datelor",
    countryPh: "unde ții copiile",
    providerFields: "Completează numele public și țara datelor.",
    submitClient: "Creează cont de client",
    submitProvider: "Creează cont de furnizor",
  },
  verify: {
    title: "Confirmă adresa de e-mail",
    subtitle: "Ți-am trimis un cod de 6 cifre la {{email}}. Introdu-l aici.",
    code: "Cod de confirmare",
    submit: "Confirmă",
    resend: "Retrimite codul",
    resent: "Ți-am trimis un cod nou.",
    later: "Mai târziu",
    invalid: "Codul nu este corect sau a expirat.",
    needed: "Confirmă-ți adresa de e-mail ca să poți crea un seif.",
    verifyNow: "Confirmă acum",
  },
  forgot: {
    title: "Resetează parola",
    subtitle: "Îți trimitem pe e-mail un cod de 6 cifre.",
    send: "Trimite codul",
    sent: "Dacă există un cont cu acest e-mail, ți-am trimis un cod.",
    code: "Codul din e-mail",
    newPassword: "Parola nouă",
    submit: "Schimbă parola",
    done: "Parola a fost schimbată. Intră în cont cu parola nouă.",
    backToLogin: "Înapoi la autentificare",
  },
  steps: {
    label: "Pașii depozitării", // design
    upload: "Încărcare",
    seal: "Sigilare",
    space: "Spațiu și cheie",
    providers: "Furnizori",
    payment: "Plată",
  },
  main: {
    title: "Seifurile mele", // design
    haveCode: "Am un cod de arhivare", // design
    newVault: "Seif nou", // design
    openSection: "Spațiu temporar deschis", // design
    openUntil_one: "Mai poți încărca {{count}} zi.",
    openUntil_few: "Mai poți încărca {{count}} zile.",
    openUntil_other: "Mai poți încărca {{count}} de zile.",
    uploaded: "{{size}} încărcat", // design
    ofQuota: "din {{size}}", // design
    usedAria: "{{pct}}% din spațiu ocupat", // design
    open: "Deschide", // design
    sealedSection: "Seifuri sigilate",
    colName: "Nume", // design
    colSize: "Mărime", // design
    colStatus: "Stare", // design
    recover: "Recuperează", // design
    seeStatus: "Vezi starea", // design
    empty: "Nu ai încă niciun seif. Începe cu „Seif nou”.",
    emptySealed: "Nicio arhivă sigilată încă.",
    pendingPayment: "Așteaptă plata: {{done}} din {{count}} confirmate.",
    continuePayment: "Continuă plata",
    expired: "Spațiul temporar a expirat pe {{date}}. Datele se șterg în 48 de ore dacă nu prelungești.",
    extend: "Prelungește",
    incoming: "Seifuri transferate către tine",
    incomingFrom: "De la {{email}} · {{size}} · expiră pe {{date}}",
    accept: "Acceptă",
    decline: "Refuză",
    outgoing: "Transferuri trimise",
    outgoingTo: "Către {{email}} · expiră pe {{date}}",
    cancelTransfer: "Anulează transferul",
    colCopies: "Copii",
    colVerified: "Ultima verificare",
    available: "Disponibil",
    archiving: "Se arhivează",
    copiesLost_one: "{{count}} copie pierdută",
    copiesLost_few: "{{count}} copii pierdute",
    copiesLost_other: "{{count}} de copii pierdute",
    providersLine_one: "{{count}} furnizor: {{countries}}.",
    providersLine_few: "{{count}} furnizori: {{countries}}.",
    providersLine_other: "{{count}} de furnizori: {{countries}}.",
  },
  status: {
    pending_payment: "Neplătit",
    open: "Deschis",
    sealed: "Sigilat",
    archived: "Arhivat", // design
    expired: "Expirat",
    deleted: "Șters",
    restoring: "Recuperare în curs", // design
    restoreReady: "Gata de descărcat",
  },
  newVault: {
    title: "Seif nou", // design
    name: "Numele seifului", // design
    namePlaceholder: "De exemplu: Arhiva foto 2019–2024",
    size: "Cât spațiu temporar îți trebuie?", // design
    period: "Cât timp ai nevoie ca să încarci?", // design
    periodNote:
      "Spațiul temporar e doar locul în care îți aduni fișierele. Când sigilezi, el se închide și nu mai plătești nimic pentru el.", // design
    key: "Cheia seifului", // design
    keyType: "Tipul cheii", // design
    modePassphrase: "Parolă", // design
    modeAge: "Cheie age", // design
    passphraseAria: "Parola seifului", // design
    passphraseConfirm: "Repetă parola seifului",
    passphraseHint: "Cel puțin 12 caractere. Nu o trimitem nicăieri și nu o putem recupera.",
    passphraseMismatch: "Parolele nu coincid.",
    passphraseShort: "Parola seifului trebuie să aibă cel puțin 12 caractere.",
    agePublicAria: "Cheie publică age", // design
    generate: "Generează una", // design
    generated: "Cheia secretă a fost salvată în {{path}}.",
    generatedCheck: "Am pus o copie a fișierului cheii și în afara acestui calculator.",
    generateCancelled: "Nu ai salvat fișierul cheii, așa că nu am generat nicio cheie.",
    invalidKey: "Asta nu pare o cheie publică age (age1…).",
    keepIt: "Păstreaz-o. Fără ea, datele nu mai pot fi deschise.", // design
    totalNow: "Total acum",
    onceNote: "Plătești o singură dată, fiecărui furnizor: spațiul temporar și arhivarea spațiului ales. Sigilarea e gratuită. Spațiul nefolosit nu se rambursează.",
    nameRequired: "Dă un nume seifului.",
    preparingKey: "Pregătim cheia…",
    summary: "Rezumat",
    sumSpace: "Spațiu temporar",
    sumTime: "Timp de încărcare",
    sumCrypto: "Criptare",
    keyLabelAge: "cheie age",
    keyLabelPass: "parolă",
    priceLater: "Prețul depinde de furnizorii aleși la pasul următor.",
    chooseProviders: "Alege furnizorii",
  },
  staging: {
    remaining_one: "Spațiu temporar deschis, mai e {{count}} zi",
    remaining_few: "Spațiu temporar deschis, mai sunt {{count}} zile", // design
    remaining_other: "Spațiu temporar deschis, mai sunt {{count}} de zile",
    expiredTitle: "Spațiul temporar a expirat",
    drop: "Trage aici fișiere sau foldere", // design
    pickFiles: "Alege de pe calculator", // design
    pickFolder: "Alege un folder",
    colItem: "În seif", // design
    colSize: "Mărime", // design
    colStatus: "Stare", // design
    st_done: "Încărcat", // design
    st_uploading: "Se încarcă {{pct}}%",
    st_queued: "În așteptare",
    st_paused: "Pus pe pauză",
    st_failed: "Eroare",
    files_one: "{{done}} din {{count}} fișier",
    files_few: "{{done}} din {{count}} fișiere",
    files_other: "{{done}} din {{count}} de fișiere",
    pause: "Pauză",
    resume: "Continuă",
    cancelItem: "Oprește",
    deleteItem: "Șterge",
    deleteConfirmTitle: "Ștergi „{{name}}” din seif?",
    deleteConfirm: "Fișierele încărcate se șterg din spațiul temporar. Spațiul ocupat se eliberează.",
    empty: "Încă nu ai adăugat nimic.",
    quotaUsed: "{{used}}", // design ("412 GB")
    quotaOf: "din {{quota}}", // design
    expires: "Spațiul temporar expiră pe {{date}}.", // design
    extend: "Prelungește",
    extendTitle: "Prelungește spațiul temporar",
    extendPay: "Plătește {{amount}}",
    doneQ: "Ai terminat de încărcat?", // design
    sealNote: "La sigilare datele pleacă la arhivare, spațiul temporar se închide și primești un singur cod de arhivare, valabil la toți furnizorii. După aceea nu mai poți adăuga sau șterge fișiere.",
    archivePaid: "plătită",
    seal: "Sigilează",
    sealConfirmTitle: "Sigilezi „{{name}}”?",
    sealConfirmBody:
      "Sigilarea nu se poate anula: după ea nu mai poți adăuga sau șterge fișiere. Cei {{size}} încărcați pleacă la arhivare și primești codul de arhivare.",
    sealConfirmPaid: "Arhivarea e deja plătită fiecărui furnizor, de la crearea seifului. Nu mai plătești nimic acum.",
    waitUploads_one: "Așteaptă să se termine încărcarea ({{count}} fișier rămas).",
    waitUploads_few: "Așteaptă să se termine încărcarea ({{count}} fișiere rămase).",
    waitUploads_other: "Așteaptă să se termine încărcarea ({{count}} de fișiere rămase).",
    sealEmpty: "Adaugă cel puțin un fișier înainte de sigilare.",
    savingList: "Salvăm lista criptată a fișierelor…",
    unknownObjects_one: "Seiful are {{count}} fișier încărcat de pe alt dispozitiv. Deblochează seiful ca să-l vezi și să poți sigila.",
    unknownObjects_few:
      "Seiful are {{count}} fișiere încărcate de pe alt dispozitiv. Deblochează seiful ca să le vezi și să poți sigila.",
    unknownObjects_other:
      "Seiful are {{count}} de fișiere încărcate de pe alt dispozitiv. Deblochează seiful ca să le vezi și să poți sigila.",
    unlockImport: "Deblochează",
    connectionLost: "Încărcarea s-a oprit: {{error}}",
    resumeAll: "Reia încărcarea",
    deleteVault: "Șterge seiful",
    deleteVaultTitle: "Ștergi seiful?",
    deleteVaultBody: "Tot ce ai încărcat se șterge, iar sumele plătite furnizorilor (spațiu temporar și arhivare) nu se rambursează.",
    notOpen: "Seiful nu mai primește fișiere.",
    archivePaidAt: "Arhivare la {{name}}, {{amount}}",
    destUpToDate: "la zi",
    destCopying: "se copiază, {{pct}}%",
    destFailed_one: "eroare la {{count}} fișier",
    destFailed_few: "eroare la {{count}} fișiere",
    destFailed_other: "eroare la {{count}} de fișiere",
    extendNote: "Fiecare furnizor își încasează singur prelungirea. Noua dată se aplică după ce toate plățile sunt confirmate.",
    extendSplit_one: "Suma se plătește furnizorului într-o singură plată.",
    extendSplit_few: "Suma se împarte în {{count}} plăți, câte una pentru fiecare furnizor.",
    extendSplit_other: "Suma se împarte în {{count}} de plăți, câte una pentru fiecare furnizor.",
    extensionPending: "Ai deja o prelungire care așteaptă plata.",
    extensionWaiting_one: "Prelungire de {{count}} zi neplătită",
    extensionWaiting_few: "Prelungire de {{count}} zile neplătită",
    extensionWaiting_other: "Prelungire de {{count}} de zile neplătită",
  },
  sealed: {
    title: "Seiful a fost sigilat", // design
    subtitle: "{{name}} a plecat la arhivare. Spațiul temporar s-a închis și nu mai plătești nimic pentru el.", // design
    codeLabel: "Codul tău de arhivare", // design
    copy: "Copiază codul", // design
    copied: "Copiat",
    pdf: "Salvează ca PDF", // design
    print: "Tipărește", // design
    warnStrong: "Păstrează codul în afara acestui calculator.", // design
    warnRest: "Datele se recuperează doar cu el: îl introduci la „Recuperează date” când vrei arhiva înapoi.", // design
    archived: "{{size}} arhivați", // design
    paid: "{{amount}} plătit la creare", // design (adapted: archiving is paid with the vault)
    sealedAt: "sigilat la {{date}}", // design
    ack: "Am salvat codul într-un loc sigur", // design
    backToVaults: "Înapoi la seifuri", // design
    reveal: "Arată codul",
    alreadyAcked: "Ai confirmat deja că ai salvat codul. Din motive de siguranță nu îl mai putem afișa.",
    pdfTitle: "ZeroBunker — cod de arhivare",
    pdfVault: "Seif: {{name}}",
    pdfFooter: "Păstrează această foaie în afara calculatorului. Fără cod, datele nu pot fi recuperate.",
    titleCountries: "Seiful a fost sigilat în {{n}} țări",
    titleProviders: "Seiful a fost sigilat la {{n}} furnizori",
    subtitleN: "{{name}} are {{copies}} copii independente. Un singur cod le deschide pe toate.",
    tapeId: "ID casetă {{label}}",
    archiving: "se arhivează",
    warnRestN: "Cu ele recuperezi arhiva de la oricare dintre cei {{copies}} furnizori.",
    warnStrongN: "Păstrează codul și cheia seifului în afara acestui calculator.",
  },
  detail: {
    back: "Seifurile mele", // design
    meta: "{{code}} · {{size}} · sigilat la {{date}}", // design
    statusTitle: "Stare", // design
    st_archived: "Disponibil, în bune condiții", // design (archived)
    st_sealed: "Sigilat, în curs de arhivare",
    st_open: "Spațiu temporar deschis",
    archivedAt: "Pe bandă din {{date}}.",
    copiesTitle: "Copii",
    actions: "Acțiuni", // design
    restore: "Recuperează datele", // design
    transfer: "Transferă către alt utilizator", // design
    transferNote: "La transfer, seiful trece cu totul în contul celuilalt utilizator.", // design
    contents: "Conținut",
    contentsLocked: "Lista fișierelor e criptată cu cheia seifului. Deblochează seiful ca s-o vezi.",
    unlock: "Deblochează",
    files_one: "{{count}} fișier · {{size}}",
    files_few: "{{count}} fișiere · {{size}}",
    files_other: "{{count}} de fișiere · {{size}}",
    colPath: "Fișier",
    colSize: "Mărime",
    colModified: "Modificat",
    noManifest: "Seiful nu are încă o listă de fișiere.",
    activeRestore: "Recuperare în curs",
    seeRestore: "Vezi starea", // design
    rename: "Redenumește",
    renameTitle: "Redenumește seiful",
    pendingTransfer: "Invitație de transfer trimisă către {{email}}.",
    colProvider: "Furnizor",
    colTapes: "ID casetă",
    colCopyStatus: "Stare",
    verifiedAt: "verificată {{date}}",
    copiesNote: "Fiecare furnizor ține o copie completă. Poți recupera datele de la oricare copie disponibilă.",
  },
  transfer: {
    title: "Transferă seiful", // design
    body: "„{{name}}” trece în contul altui utilizator. După ce acceptă, tu nu îl mai vezi și nu îl mai poți recupera.", // design
    email: "E-mailul destinatarului", // design
    emailPlaceholder: "nume@exemplu.ro", // design
    ack: "Înțeleg că transferul nu mai poate fi anulat după ce este acceptat.", // design
    note: "Destinatarul primește o invitație pe e-mail și trebuie să o accepte din contul lui.", // design
    cancel: "Renunță", // design
    send: "Trimite invitația", // design
    sent: "Invitația a fost trimisă.",
  },
  unlock: {
    title: "Deblochează seiful",
    passBody: "Introdu parola seifului. O folosim doar pe acest calculator, ca să decriptăm cheia.",
    passLabel: "Cheia seifului", // design (RestoreStatus)
    keyBody: "Alege fișierul cu cheia secretă age a seifului.",
    pickKey: "Alege fișierul cheii",
    submit: "Deblochează",
    wrong: "Cheia sau parola nu se potrivesc cu acest seif.",
    unlocked: "Seif deblocat pe acest calculator.",
  },
  restore: {
    title: "Recuperează date", // design
    code: "Cod de arhivare", // design
    found: "Arhivă găsită: {{name}}, {{size}}, {{copies}}",
    notFound: "Nu am găsit nicio arhivă cu acest cod în contul tău.",
    lookup: "Caută arhiva",
    speedQ: "Cât de repede ai nevoie de date?", // design
    h24: "În 24 de ore", // design
    h24Note: "Cel mai rapid, pentru urgențe", // design
    d7: "În 7 zile", // design
    d7Note: "Echilibrat", // design
    d30: "În 30 de zile", // design
    d30Note: "Cel mai ieftin, dacă nu te grăbești", // design
    rate: "{{rate}} €/TB", // design
    summary: "Rezumat", // design
    archive: "Arhivă", // design
    term: "Termen de livrare", // design
    singleTerm: "Termen de livrare: {{term}}",
    singleRate: "{{rate}} €/TB, calculat pe mărimea arhivei",
    noTiers: "Recuperarea nu este disponibilă momentan. Încearcă din nou mai târziu.",
    speedUnavailable: "Termenul ales nu mai este disponibil. Am actualizat opțiunile.",
    total: "Total", // design
    pay: "Plătește și pornește recuperarea", // design
    note: "Termenul curge din momentul plății. Te anunțăm în aplicație când datele sunt gata de descărcat.", // design
    activeExists: "Pentru acest seif există deja o recuperare în curs.",
    rateLimited: "Prea multe încercări. Așteaptă puțin și încearcă din nou.",
    copyQ: "Din care copie?",
    verifiedOn: "verificată {{date}}",
    notYetArchived: "încă se arhivează",
    noCopies: "Nicio copie a acestei arhive nu este disponibilă pentru recuperare.",
    provider: "Furnizor",
    payTitle: "Plata recuperării",
    copySuspended: "Copia de la {{name}} nu poate fi recuperată acum (furnizor suspendat).",
    copyUnavailable: "Copia aleasă nu mai poate fi recuperată acum. Alege altă copie.",
  },
  restoreStatus: {
    inProgress: "Recuperare în curs", // design
    ready: "Datele sunt gata", // design
    pendingPayment: "Așteptăm plata",
    failed: "Recuperarea nu a reușit",
    cancelled: "Recuperarea a fost anulată",
    expired: "Descărcarea a expirat",
    meta: "{{name}}, {{size}}, cod <mono>{{code}}</mono>", // design
    stepsLabel: "Etapele recuperării", // design
    s1: "Plată confirmată", // design
    s1Note: "{{date}}, {{amount}}, livrare în {{term}}", // design
    term_h24: "24 de ore",
    term_d7: "7 zile",
    term_d30: "30 de zile",
    s1Pending: "Așteptăm confirmarea plății",
    s2: "Arhiva este scoasă din depozit", // design
    s2Now: "În lucru acum", // design
    s2Queued: "La rând",
    s2Done: "Încheiat pe {{date}}", // design
    s3: "Date disponibile pentru descărcare", // design
    s3Next: "Urmează, cel târziu pe {{date}}", // design
    s3Ready: "Alege folderul și pornește descărcarea", // design
    dueBy: "Gata cel târziu pe", // design
    canClose: "Poți închide aplicația. Te anunțăm aici când datele sunt gata de descărcat.", // design
    whereTo: "Unde salvăm datele?", // design
    change: "Schimbă", // design
    choose: "Alege",
    noFolder: "Alege un folder",
    vaultKey: "Cheia seifului", // design
    pickKeyFile: "Alege fișierul cheii",
    keyFileLoaded: "Cheia este încărcată.",
    download: "Descarcă și decriptează {{size}}", // design
    availableFor_one: "Datele rămân disponibile {{count}} zi de la livrare. După aceea e nevoie de o nouă recuperare.",
    availableFor_few: "Datele rămân disponibile {{count}} zile de la livrare. După aceea e nevoie de o nouă recuperare.", // design (placeholder filled)
    availableFor_other: "Datele rămân disponibile {{count}} de zile de la livrare. După aceea e nevoie de o nouă recuperare.",
    availableUntil: "Descărcarea e disponibilă până pe {{date}}.",
    downloading: "Descărcăm și decriptăm: {{done}} din {{total}} fișiere",
    current: "Acum: {{path}}",
    doneTitle_one: "Gata. {{count}} fișier a fost verificat (SHA-256) și decriptat.",
    doneTitle_few: "Gata. Toate cele {{count}} fișiere au fost verificate (SHA-256) și decriptate.",
    doneTitle_other: "Gata. Toate cele {{count}} de fișiere au fost verificate (SHA-256) și decriptate.",
    open: "Deschide folderul",
    cancelDownload: "Oprește",
    resumeDownload: "Continuă descărcarea",
    downloadFailed: "Descărcarea s-a oprit: {{error}}",
    payNow: "Plătește",
    from: "de la {{name}}",
    copyLost: "Furnizorul a declarat pierdută copia din care recuperai. Pornește o recuperare nouă din altă copie.",
  },
  account: {
    title: "Contul meu", // design
    profile: "Profil", // design
    name: "Nume", // design
    email: "E-mail", // design
    password: "Parolă", // design
    edit: "Modifică", // design
    change: "Schimbă", // design
    emailVerified: "confirmat",
    emailUnverified: "neconfirmat",
    preferences: "Preferințe",
    language: "Limba",
    theme: "Aspect",
    themeSystem: "Ca sistemul",
    themeDark: "Întunecat",
    themeLight: "Luminos",
    payments: "Plăți",
    payDate: "Data",
    payPurpose: "Pentru",
    payAmount: "Sumă",
    payStatus: "Stare",
    noPayments: "Nicio plată încă.",
    purpose_vault: "Seif nou (spațiu + arhivare)",
    purpose_staging: "Spațiu temporar", // legacy rows
    purpose_staging_extend: "Prelungire spațiu",
    purpose_archive: "Arhivare", // legacy rows
    purpose_restore: "Recuperare",
    pay_pending: "În așteptare",
    pay_paid: "Plătit",
    pay_failed: "Eșuat",
    pay_expired: "Expirat",
    loggedIn: "Ești logat pe acest calculator. Seifurile și arhivele rămân în cont și după ce ieși.", // design
    logout: "Ieși din cont", // design
    renameTitle: "Modifică numele",
    passwordTitle: "Schimbă parola",
    currentPassword: "Parola actuală",
    newPassword: "Parola nouă",
    passwordChanged: "Parola a fost schimbată.",
    wrongPassword: "Parola actuală nu este corectă.",
    server: "Server: {{url}}",
    deleteTitle: "Șterge contul",
    deleteIntro:
      "Șterge definitiv contul și toate seifurile din el. Arhivele aflate deja pe bandă devin irecuperabile, pentru tine și pentru noi. Nu se rambursează nimic.",
    deleteOpen: "Șterge contul…",
    deleteDialogTitle: "Șterge definitiv contul",
    deleteLoading: "Verificăm ce este în cont…",
    deleteNotAllowed: "Conturile de administrator al platformei nu pot fi șterse din aplicație.",
    deleteWhat: "Ce se șterge",
    delVaults: "Seifuri",
    delArchived: "dintre care pe bandă: devin definitiv irecuperabile",
    delSealed: "dintre care sigilate, încă nescrise pe bandă: arhivarea nu se mai face",
    delStaging: "dintre care în spațiul temporar: datele încărcate se șterg acum",
    delUnpaid: "dintre care neplătite",
    delRestoresInProgress: "Recuperări plătite în curs: se anulează",
    delRestoresReady: "Recuperări gata de descărcare: copiile pregătite se șterg",
    delTransfers: "Transferuri de seifuri în așteptare: se anulează",
    delPayments: "Plăți neterminate: se anulează",
    delTape:
      "Arhivele de pe bandă nu se șterg imediat de pe casete, dar nimeni, nici noi, nu le mai poate găsi sau decripta: informațiile necesare se șterg acum. Ele dispar definitiv la reciclarea casetelor.",
    delNoRefund: "Nu se rambursează nimic: nici spațiul, nici arhivarea, nici recuperările deja plătite.",
    delNoRefundInProgress: "Asta include recuperarea în curs și orice seif plătit care nu este încă pe bandă.",
    delKept:
      "Păstrăm doar evidența plăților, anonimizată, așa cum cere legislația contabilă. Adresa de e-mail devine liberă și o poți folosi pentru un cont nou.",
    delLocal:
      "Vei fi deconectat de pe toate dispozitivele, iar aplicația uită cheile deblocate, încărcările salvate și folderele alese pentru descărcare.",
    deletePassword: "Parola ta",
    deleteAck: "Înțeleg că ștergerea este definitivă și că arhivele mele de pe bandă nu mai pot fi recuperate de nimeni.",
    deleteConfirm: "Șterge contul definitiv",
    deleteWrongPassword: "Parola nu este corectă.",
    deleteRateLimited: "Prea multe încercări. Așteaptă câteva minute și încearcă din nou.",
    payTo: "către",
    pay_confirming: "Se confirmă",
    pay_needs_review: "În verificare la furnizor",
    deleteProviderHasCopies: "Contul are un furnizor care încă găzduiește copii ale clienților. Furnizorul trebuie mai întâi închis de administratorul platformei.",
    providerTitle: "Furnizor de stocare",
    providerIntro: "Ai casete LTO și spațiu S3? Poți găzdui copii pentru alți clienți și încasa direct de la ei.",
    becomeProvider: "Devino furnizor",
  },
  copyStatus: {
    pending_payment: "Neplătită",
    open: "Se încarcă",
    sealed: "Se arhivează",
    archived: "Pe bandă",
    lost: "Pierdută",
    cancelled: "Renunțată",
  },
  providers: {
    title: "Cine îți păstrează copiile?",
    intro: "Alege între unul și trei furnizori. Fiecare ține o copie completă, în țara lui. Istoricul de mai jos este public și vine din verificările lunare.",
    back: "Spațiu și cheie",
    sortBy: "Ordonează după",
    sortPrice: "preț",
    sortCountry: "țară",
    sortHistory: "istoric",
    none: "Momentan nu există furnizori aprobați. Încearcă din nou mai târziu.",
    totalNow: "{{amount}} acum",
    split: "spațiu {{staging}} + arhivare {{archive}}",
    pick: "Alege",
    picked: "Ales",
    max: "Poți alege cel mult {{max}} furnizori.",
    firstVault: "Primul seif",
    sealedTotal: "Sigilat în total",
    checks: "Verificări lunare",
    checksValue: "{{done}} din {{expected}}",
    lost: "Date pierdute",
    noIncident: "niciun incident",
    incidents_one: "{{count}} incident,",
    incidents_few: "{{count}} incidente,",
    incidents_other: "{{count}} de incidente,",
    publicReport: "raport public",
    payWith: "Plată: {{methods}}",
    methodCard: "card",
    methodBitcoin: "Bitcoin",
    countNone: "Niciun furnizor ales",
    count1: "O copie, într-o țară",
    countN_one: "O copie, într-o țară",
    countN_few: "{{count}} copii în {{count}} țări",
    countN_other: "{{count}} de copii în {{count}} de țări",
    totalNote: "Spațiu temporar, {{size}} × {{days}} zile, plus arhivarea spațiului ales, la fiecare furnizor. Plătești acum, o singură dată; sigilarea e gratuită.",
    continue: "Continuă la plată",
    reportTitle: "Incidente publice: {{name}}",
    affected: "Copii afectate: {{count}}",
    adminNote: "Nota platformei: {{note}}",
    unavailable: "Unul dintre furnizorii aleși nu mai primește seifuri noi. Am actualizat lista; alege din nou.",
  },
  checkout: {
    title: "Plată",
    intro1: "Furnizorul își încasează direct partea, pentru",
    introN_one: "Furnizorul își încasează direct partea, pentru",
    introN_few: "Fiecare furnizor își încasează singur partea, deci sunt {{count}} plăți separate, pentru",
    introN_other: "Fiecare furnizor își încasează singur partea, deci sunt {{count}} de plăți separate, pentru",
    opensWhen1: "Seiful se deschide când plata este confirmată.",
    opensWhenN_one: "Seiful se deschide când plata este confirmată.",
    opensWhenN_few: "Seiful se deschide când toate cele {{count}} plăți sunt confirmate.",
    opensWhenN_other: "Seiful se deschide când toate cele {{count}} de plăți sunt confirmate.",
    confirmedOf: "{{done}} din {{count}} confirmată.",
    openVault: "Deschide seiful",
    later: "Plătesc mai târziu",
    dead: "Seiful nu mai așteaptă plata (a expirat sau a fost șters). Creează unul nou.",
    dropTitle: "Renunți la {{name}}?",
    dropBody_one: "Copia de la acest furnizor nu se mai face. Seiful rămâne cu {{count}} copie. Nu plătești nimic acestui furnizor.",
    dropBody_few: "Copia de la acest furnizor nu se mai face. Seiful rămâne cu {{count}} copii. Nu plătești nimic acestui furnizor.",
    dropBody_other: "Copia de la acest furnizor nu se mai face. Seiful rămâne cu {{count}} de copii. Nu plătești nimic acestui furnizor.",
    dropConfirm: "Renunță la acest furnizor",
    dropPaid: "Copia de la acest furnizor e deja plătită, deci nu mai poate fi renunțată.",
    dropInProgress: "Plata către acest furnizor e în curs de confirmare. Așteaptă rezultatul.",
    dropLast: "Seiful trebuie să rămână cu cel puțin un furnizor.",
  },
  pay: {
    title: "Plată",
    amount: "Sumă",
    provider: "Furnizor",
    separate_one: "Este o singură plată, către furnizor.",
    separate_few: "Sunt {{count}} plăți separate, câte una pentru fiecare furnizor.",
    separate_other: "Sunt {{count}} de plăți separate, câte una pentru fiecare furnizor.",
    method: "Metoda de plată",
    card: "Card",
    bitcoin: "Bitcoin",
    payAmount: "Plătește {{amount}}",
    cardWaiting: "Am deschis pagina de plată a furnizorului în browser. Revino aici după ce plătești.",
    showBitcoin: "Arată adresa Bitcoin",
    sendPrefix: "Trimite",
    sendTo: "la adresa Bitcoin a furnizorului:",
    copyAddress: "Copiază adresa",
    copyAmount: "Copiază suma",
    copied: "Copiat",
    qrLabel: "Cod QR pentru plata Bitcoin",
    quoteValid: "Suma e valabilă încă {{time}} (curs {{rate}} €/BTC).",
    exactAmount: "Trimite exact această sumă, dintr-o singură tranzacție, înainte să expire. O sumă mai mică sau trimisă după expirare nu se confirmă automat.",
    waitingNetwork: "Așteptăm plata în rețea",
    quoteExpired: "Suma în Bitcoin a expirat. Dacă n-ai trimis încă, cere o sumă nouă.",
    newQuote: "Calculează o sumă nouă",
    confirming: "Am văzut plata. Așteptăm confirmarea în rețea",
    confirmations: "{{count}} confirmări",
    needsReview: "Furnizorul îți verifică plata: suma primită nu se potrivește exact sau a ajuns după expirare. Te anunțăm aici după ce o acceptă; nu trimite din nou.",
    paidCard: "Plătit cu cardul",
    paidBitcoin: "Plătit în Bitcoin",
    failed: "Plata nu a reușit. Poți încerca din nou.",
    expired: "Plata a expirat. Poți încerca din nou.",
    drop: "Renunță la acest furnizor",
    addressBusy: "Furnizorul primește plăți Bitcoin pe o singură adresă și are deja o plată deschisă. Plătește cu cardul sau încearcă mai târziu.",
    suspended: "Furnizorul nu primește plăți momentan.",
    methodUnavailable: "Furnizorul nu oferă această metodă de plată.",
    rateUnavailable: "Nu putem calcula acum suma în Bitcoin. Încearcă din nou peste puțin timp.",
    inProgress: "Plata e deja în curs de confirmare.",
    confirmationsOf: "{{count}} din {{total}} confirmări",
    received: "Primit {{got}} BTC din {{want}} BTC",
    restoreExpired: "Plata recuperării a expirat. Pornește o recuperare nouă din „Recuperează date”.",
  },
} as const;

export default ro;
