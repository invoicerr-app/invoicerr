import sys; sys.path.insert(0,sys.argv[1]); from sub import sub
s='backend/src/modules/clients/clients.service.ts'
a=open(s).read(); i=a.index('    const results = await prisma.client.findMany({'); j=a.index('    await dispatchWebhookSafely(',i)
seg=a[i:j].replace('{ contains: query }','match'); 
open(s,'w').write(a[:i]+"    const match = { contains: query, mode: 'insensitive' as const };\n"+seg+a[j:])
t='backend/src/modules/clients/clients.supplier-role.spec.ts'
sub(t,"""    it('the exclusion also applies to the empty-query""","""    it('matches whatever the case typed', async () => {
      for (const query of ['recherche', 'RECHERCHE']) {
        const ids = (await service.searchClients(companyId, query)).map((c) => c.id);
        expect(ids).toEqual(expect.arrayContaining([supplierClientId, ordinaryClientId]));
      }
    });

    it('the exclusion also applies to the empty-query""")
