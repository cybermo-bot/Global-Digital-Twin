# The nervous system twin

The body scale of Sentinel holds a working model of one person's nervous system. It is the person the camera followed down from the planet, and what happens in their brain, spinal cord and nerves comes from the same simulation as the outbreak above them. West Nile virus is a neurological disease, so the body scale shows where an outbreak ends: in anterior horn cells, the thalamus and an EEG that slows down.

Every number the models use is in `data/neuro-parameters.json`, with its status (CITED, DERIVED, ASSUMED) and its source, in the same format as the outbreak parameters.

## How the pieces connect

```
outbreak model (src/sim/model.ts)
  -> display agent with an outcome, infection day and seed (src/sim/agents.ts)
  -> within-host course: blood virus, CNS virus, inflammation, neuron loss (src/sim/withinhost.ts)
  -> state of the nervous system on the visible day (src/neuro/link.ts, src/neuro/subject.ts)
  -> virtual brain, EEG, axons, nerve conduction, BOLD and connectivity (src/neuro/*)
  -> body view and NeuroLab (src/scales/body, src/ui/panels/NeuroLab.tsx)
```

The body never contradicts the population. If the person you picked in the village was drawn as an asymptomatic infection, their brain stays healthy. If they were drawn as neuroinvasive disease, the body shows week 3 of their illness when the timeline is at week 3 after their infection.

## The models

**Virtual brain** (`brain.ts`). A network of Jansen and Rit neural masses, one per region of the Hagmann 998-region human structural connectome, coupled through its fibre weights with conduction delays from the fibre lengths. This is the framework of The Virtual Brain (Sanz Leon et al. 2013) and of recent virtual brain twin work. It runs in a worker in real time and produces an alpha rhythm in a healthy brain.

**From disease to brain state** (`link.ts`). Neuron loss is spread over regions by West Nile tropism: anterior horn of the spinal cord, brainstem, thalamus and basal ganglia, and cerebellum, with cortex and white matter much less affected (Guarner 2004, Sejvar 2003). Inflammation slows the synaptic kinetics, deep grey loss weakens thalamic drive and cortical loss lowers gain. The result is the diffuse slowing seen on the EEG in encephalitis. A share of neuroinvasive cases develops asymmetric acute flaccid paralysis, one limb first.

**EEG** (`eeg.ts`). The 19 electrodes of the 10-20 system placed by Jasper's rules on the head of the body model, and a lead field that projects the pyramidal cell potentials of every region onto them. NeuroLab shows the live traces, the dominant frequency and band power.

**Myelinated axon** (`axon.ts`). A compartmental cable model with CRRSS sodium kinetics at the nodes of Ranvier (Chiu et al. 1979, in the form of Sweeney et al. 1987). It gives conduction velocity from fibre diameter and the slowing caused by thinner myelin.

**Nerve conduction study** (`ncs.ts`). A virtual median nerve study built from a pool of motor units and sensory fibres, each with its own diameter and therefore its own velocity from the axon model. Loss of anterior horn cells removes motor units, so the compound muscle action potential shrinks while sensory responses stay normal, which is the electrodiagnostic picture of West Nile poliomyelitis.

**BOLD and functional connectivity** (`balloon.ts`, `fc.ts`). The Balloon-Windkessel haemodynamic model with the priors of Friston et al. 2003 turns neural activity into a BOLD signal. NeuroLab correlates it region by region (66 regions) and compares the result with the structural connectome, the standard check of a virtual brain.

**NeuroLab** offers two what-ifs on the person: force acute flaccid paralysis, and add demyelination to see the conduction study change.

## Choices that shape what you see

- The connectome is symmetrised (the mean of both directions) and normalised by its largest weight. Diffusion imaging cannot tell fibre direction, so the published matrix is close to symmetric anyway.
- 9 of the 998 regions have no connection in the published matrix. They are kept and run on their own input only.
- Slower synaptic kinetics are applied with the area of each postsynaptic potential kept constant, so inflammation changes rhythm without also changing the overall drive.
- Impulses travelling along the peripheral nerves in the body view are shown 200 times slower than real so the eye can follow them. The NeuroLab numbers use real speeds.
- The healthy nervous system is the default. Disease appears only when the outbreak model infects that person.

## What it is not

It is not a patient-specific model. The connectome is a group average of healthy adults, and the neuron loss is a regional average, not imaging of a real case. The EEG is a forward model on a body mesh, not a fitted head model. It is a teaching and exploration tool built on published models, and the in-app model card says so.
