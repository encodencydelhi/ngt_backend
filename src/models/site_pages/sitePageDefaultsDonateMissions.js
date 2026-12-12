export const DONATE_MISSION_PAGE_KEYS = ["donateDisasterRelief","donateMeriBetiMeraAbhiman","donateWomensSkills","donateHealthCamps","donateArogyaSangoshthi","donateGrandMasterYoga","donateAyuryujam","donateAyushMitra","donateArogyaFilmFestival","donateAviralGanga","donateSwachhSwasthBharat","donatePlantation","donateRangshala","donateFolkTribalArt","donateBhagwatKatha","donateAnnSewa","donateMokshaSewa"];

export const DONATE_MISSION_PAGE_DEFAULTS = {
  "donateDisasterRelief": {
    "title": "Donate: Disaster Relief",
    "path": "/donate/disaster-relief",
    "sections": {
      "hero": {
        "isActive": true,
        "category": "Humanitarian Services",
        "title": "Disaster Relief",
        "subtitle": "When a disaster disrupts daily life, help families meet immediate food needs through dry ration relief.",
        "heroImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073047/site_pages/defaults/donate/missions/disaster-relief-hero.webp",
        "heroImageAlt": "Disaster Relief – illustrative image"
      },
      "supportSection": {
        "isActive": true,
        "supportEyebrow": "Support this mission",
        "supportHeading": "Choose where your donation can help.",
        "supportNote": "Pick one activity and choose an amount that works for you.",
        "pointsLabel": "What your donation can support",
        "items": [
          {
            "title": "Emergency dry rations",
            "amount": "",
            "description": "Help make packed rice, flour and pulses available to families affected by a disaster.",
            "point1": "Packed staples such as rice, flour and pulses",
            "point2": "Supplies assembled for household use",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073045/site_pages/defaults/donate/missions/disaster-relief-1.webp",
            "imageAlt": "Emergency dry rations",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Ration-kit packing",
            "amount": "",
            "description": "Support packing and labelling dry food supplies for distribution.",
            "point1": "Food-safe packing and labels",
            "point2": "Organising the kits before distribution",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073046/site_pages/defaults/donate/missions/disaster-relief-2.webp",
            "imageAlt": "Ration-kit packing",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Relief distribution",
            "amount": "",
            "description": "Support transport and coordination to help supplies reach affected communities.",
            "point1": "Transport for packed relief kits",
            "point2": "Local coordination at distribution points",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073046/site_pages/defaults/donate/missions/disaster-relief-3.webp",
            "imageAlt": "Relief distribution",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          }
        ]
      },
      "helpSection": {
        "isActive": true,
        "helpTitle": "Need help deciding?",
        "helpText": "Ask us about the mission or other ways to give.",
        "helpLinkLabel": "Ask the Trust",
        "helpLinkHref": "/contact"
      }
    },
    "seo": {
      "metaTitle": "Disaster Relief | Donate | Namo Gange Trust",
      "metaDescription": "When a disaster disrupts daily life, help families meet immediate food needs through dry ration relief.",
      "metaKeywords": "Disaster Relief, Humanitarian Services, Namo Gange Trust, donate",
      "canonicalUrl": "/donate/disaster-relief",
      "ogTitle": "Disaster Relief | Donate | Namo Gange Trust",
      "ogDescription": "When a disaster disrupts daily life, help families meet immediate food needs through dry ration relief.",
      "ogImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073047/site_pages/defaults/donate/missions/disaster-relief-hero.webp",
      "h1Tag": "Disaster Relief",
      "breadcrumbName": "Disaster Relief",
      "robotsIndex": true,
      "robotsFollow": true,
      "schemaMarkup": "",
      "canonicalTag": "",
      "openGraphTags": ""
    },
    "definition": {
      "key": "donateDisasterRelief",
      "title": "Donate: Disaster Relief",
      "path": "/donate/disaster-relief",
      "sections": [
        {
          "key": "hero",
          "name": "1. Hero Banner",
          "fields": [
            {
              "key": "category",
              "max": 80
            },
            {
              "key": "title",
              "required": true,
              "max": 120
            },
            {
              "key": "subtitle",
              "max": 400
            },
            {
              "key": "heroImage"
            },
            {
              "key": "heroImageAlt",
              "max": 200
            }
          ],
          "items": null
        },
        {
          "key": "supportSection",
          "name": "2. Support Activities",
          "fields": [
            {
              "key": "supportEyebrow",
              "max": 80
            },
            {
              "key": "supportHeading",
              "required": true,
              "max": 160
            },
            {
              "key": "supportNote",
              "max": 400
            },
            {
              "key": "pointsLabel",
              "max": 100
            }
          ],
          "items": {
            "label": "Activity card",
            "addLabel": "Add activity card",
            "canAdd": true,
            "max": 8,
            "fields": [
              {
                "key": "title",
                "required": true,
                "max": 120
              },
              {
                "key": "amount",
                "max": 20
              },
              {
                "key": "description",
                "max": 400
              },
              {
                "key": "point1",
                "max": 160
              },
              {
                "key": "point2",
                "max": 160
              },
              {
                "key": "point3",
                "max": 160
              },
              {
                "key": "point4",
                "max": 160
              },
              {
                "key": "image"
              },
              {
                "key": "imageAlt",
                "max": 200
              },
              {
                "key": "buttonLabel",
                "max": 60
              },
              {
                "key": "buttonHref"
              }
            ]
          }
        },
        {
          "key": "helpSection",
          "name": "3. Need Help Deciding",
          "fields": [
            {
              "key": "helpTitle",
              "max": 120
            },
            {
              "key": "helpText",
              "max": 300
            },
            {
              "key": "helpLinkLabel",
              "max": 80
            },
            {
              "key": "helpLinkHref"
            }
          ],
          "items": null
        }
      ]
    }
  },
  "donateMeriBetiMeraAbhiman": {
    "title": "Donate: Meri Beti Mera Abhiman",
    "path": "/donate/meri-beti-mera-abhiman",
    "sections": {
      "hero": {
        "isActive": true,
        "category": "Women’s Empowerment",
        "title": "Meri Beti Mera Abhiman",
        "subtitle": "A mentor beside her can give a girl the confidence to ask questions and keep learning. Support learning materials and practical sessions.",
        "heroImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073059/site_pages/defaults/donate/missions/meri-beti-mera-abhiman-hero.webp",
        "heroImageAlt": "Meri Beti Mera Abhiman – illustrative image"
      },
      "supportSection": {
        "isActive": true,
        "supportEyebrow": "Support this mission",
        "supportHeading": "Choose where your donation can help.",
        "supportNote": "Pick one activity and choose an amount that works for you.",
        "pointsLabel": "What your donation can support",
        "items": [
          {
            "title": "Learning materials",
            "amount": "",
            "description": "Support notebooks, activity materials and learning resources for girls.",
            "point1": "Notebooks and activity supplies",
            "point2": "Age-appropriate learning resources",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073057/site_pages/defaults/donate/missions/meri-beti-mera-abhiman-1.webp",
            "imageAlt": "Learning materials",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "School awareness sessions",
            "amount": "",
            "description": "Help organise sessions on education, rights and safety in schools and colleges.",
            "point1": "Learning aids on rights and personal safety",
            "point2": "Materials for school and college sessions",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073058/site_pages/defaults/donate/missions/meri-beti-mera-abhiman-2.webp",
            "imageAlt": "School awareness sessions",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Mentoring and skills",
            "amount": "",
            "description": "Support mentoring and practical learning activities that encourage girls to continue their education.",
            "point1": "Mentor-led group activities",
            "point2": "Practical skills exercises and materials",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073059/site_pages/defaults/donate/missions/meri-beti-mera-abhiman-3.webp",
            "imageAlt": "Mentoring and skills",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          }
        ]
      },
      "helpSection": {
        "isActive": true,
        "helpTitle": "Need help deciding?",
        "helpText": "Ask us about the mission or other ways to give.",
        "helpLinkLabel": "Ask the Trust",
        "helpLinkHref": "/contact"
      }
    },
    "seo": {
      "metaTitle": "Meri Beti Mera Abhiman | Donate | Namo Gange Trust",
      "metaDescription": "A mentor beside her can give a girl the confidence to ask questions and keep learning. Support learning materials and practical sessions.",
      "metaKeywords": "Meri Beti Mera Abhiman, Women’s Empowerment, Namo Gange Trust, donate",
      "canonicalUrl": "/donate/meri-beti-mera-abhiman",
      "ogTitle": "Meri Beti Mera Abhiman | Donate | Namo Gange Trust",
      "ogDescription": "A mentor beside her can give a girl the confidence to ask questions and keep learning. Support learning materials and practical sessions.",
      "ogImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073059/site_pages/defaults/donate/missions/meri-beti-mera-abhiman-hero.webp",
      "h1Tag": "Meri Beti Mera Abhiman",
      "breadcrumbName": "Meri Beti Mera Abhiman",
      "robotsIndex": true,
      "robotsFollow": true,
      "schemaMarkup": "",
      "canonicalTag": "",
      "openGraphTags": ""
    },
    "definition": {
      "key": "donateMeriBetiMeraAbhiman",
      "title": "Donate: Meri Beti Mera Abhiman",
      "path": "/donate/meri-beti-mera-abhiman",
      "sections": [
        {
          "key": "hero",
          "name": "1. Hero Banner",
          "fields": [
            {
              "key": "category",
              "max": 80
            },
            {
              "key": "title",
              "required": true,
              "max": 120
            },
            {
              "key": "subtitle",
              "max": 400
            },
            {
              "key": "heroImage"
            },
            {
              "key": "heroImageAlt",
              "max": 200
            }
          ],
          "items": null
        },
        {
          "key": "supportSection",
          "name": "2. Support Activities",
          "fields": [
            {
              "key": "supportEyebrow",
              "max": 80
            },
            {
              "key": "supportHeading",
              "required": true,
              "max": 160
            },
            {
              "key": "supportNote",
              "max": 400
            },
            {
              "key": "pointsLabel",
              "max": 100
            }
          ],
          "items": {
            "label": "Activity card",
            "addLabel": "Add activity card",
            "canAdd": true,
            "max": 8,
            "fields": [
              {
                "key": "title",
                "required": true,
                "max": 120
              },
              {
                "key": "amount",
                "max": 20
              },
              {
                "key": "description",
                "max": 400
              },
              {
                "key": "point1",
                "max": 160
              },
              {
                "key": "point2",
                "max": 160
              },
              {
                "key": "point3",
                "max": 160
              },
              {
                "key": "point4",
                "max": 160
              },
              {
                "key": "image"
              },
              {
                "key": "imageAlt",
                "max": 200
              },
              {
                "key": "buttonLabel",
                "max": 60
              },
              {
                "key": "buttonHref"
              }
            ]
          }
        },
        {
          "key": "helpSection",
          "name": "3. Need Help Deciding",
          "fields": [
            {
              "key": "helpTitle",
              "max": 120
            },
            {
              "key": "helpText",
              "max": 300
            },
            {
              "key": "helpLinkLabel",
              "max": 80
            },
            {
              "key": "helpLinkHref"
            }
          ],
          "items": null
        }
      ]
    }
  },
  "donateWomensSkills": {
    "title": "Donate: Women’s Skills & Participation",
    "path": "/donate/womens-skills-participation",
    "sections": {
      "hero": {
        "isActive": true,
        "category": "Women’s Empowerment",
        "title": "Women’s Skills & Participation",
        "subtitle": "Help women build practical skills and take a more active role in their communities.",
        "heroImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073078/site_pages/defaults/donate/missions/womens-skills-participation-hero.webp",
        "heroImageAlt": "Women’s Skills & Participation – illustrative image"
      },
      "supportSection": {
        "isActive": true,
        "supportEyebrow": "Support this mission",
        "supportHeading": "Choose where your donation can help.",
        "supportNote": "Pick one activity and choose an amount that works for you.",
        "pointsLabel": "What your donation can support",
        "items": [
          {
            "title": "Skills workshops",
            "amount": "",
            "description": "Help women take part in practical, hands-on learning sessions.",
            "point1": "Hands-on learning and demonstrations",
            "point2": "Group practice sessions",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073076/site_pages/defaults/donate/missions/womens-skills-participation-1.webp",
            "imageAlt": "Skills workshops",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Training materials",
            "amount": "",
            "description": "Support the tools and materials needed to practise new skills during training.",
            "point1": "Basic tools and training supplies",
            "point2": "Materials learners can use during practice",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073077/site_pages/defaults/donate/missions/womens-skills-participation-2.webp",
            "imageAlt": "Training materials",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Community participation",
            "amount": "",
            "description": "Help organise local sessions that connect women with learning and peer support.",
            "point1": "Local meet-ups and peer learning",
            "point2": "Participant outreach and coordination",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073078/site_pages/defaults/donate/missions/womens-skills-participation-3.webp",
            "imageAlt": "Community participation",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          }
        ]
      },
      "helpSection": {
        "isActive": true,
        "helpTitle": "Need help deciding?",
        "helpText": "Ask us about the mission or other ways to give.",
        "helpLinkLabel": "Ask the Trust",
        "helpLinkHref": "/contact"
      }
    },
    "seo": {
      "metaTitle": "Women’s Skills & Participation | Donate | Namo Gange Trust",
      "metaDescription": "Help women build practical skills and take a more active role in their communities.",
      "metaKeywords": "Women’s Skills & Participation, Women’s Empowerment, Namo Gange Trust, donate",
      "canonicalUrl": "/donate/womens-skills-participation",
      "ogTitle": "Women’s Skills & Participation | Donate | Namo Gange Trust",
      "ogDescription": "Help women build practical skills and take a more active role in their communities.",
      "ogImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073078/site_pages/defaults/donate/missions/womens-skills-participation-hero.webp",
      "h1Tag": "Women’s Skills & Participation",
      "breadcrumbName": "Women’s Skills & Participation",
      "robotsIndex": true,
      "robotsFollow": true,
      "schemaMarkup": "",
      "canonicalTag": "",
      "openGraphTags": ""
    },
    "definition": {
      "key": "donateWomensSkills",
      "title": "Donate: Women’s Skills & Participation",
      "path": "/donate/womens-skills-participation",
      "sections": [
        {
          "key": "hero",
          "name": "1. Hero Banner",
          "fields": [
            {
              "key": "category",
              "max": 80
            },
            {
              "key": "title",
              "required": true,
              "max": 120
            },
            {
              "key": "subtitle",
              "max": 400
            },
            {
              "key": "heroImage"
            },
            {
              "key": "heroImageAlt",
              "max": 200
            }
          ],
          "items": null
        },
        {
          "key": "supportSection",
          "name": "2. Support Activities",
          "fields": [
            {
              "key": "supportEyebrow",
              "max": 80
            },
            {
              "key": "supportHeading",
              "required": true,
              "max": 160
            },
            {
              "key": "supportNote",
              "max": 400
            },
            {
              "key": "pointsLabel",
              "max": 100
            }
          ],
          "items": {
            "label": "Activity card",
            "addLabel": "Add activity card",
            "canAdd": true,
            "max": 8,
            "fields": [
              {
                "key": "title",
                "required": true,
                "max": 120
              },
              {
                "key": "amount",
                "max": 20
              },
              {
                "key": "description",
                "max": 400
              },
              {
                "key": "point1",
                "max": 160
              },
              {
                "key": "point2",
                "max": 160
              },
              {
                "key": "point3",
                "max": 160
              },
              {
                "key": "point4",
                "max": 160
              },
              {
                "key": "image"
              },
              {
                "key": "imageAlt",
                "max": 200
              },
              {
                "key": "buttonLabel",
                "max": 60
              },
              {
                "key": "buttonHref"
              }
            ]
          }
        },
        {
          "key": "helpSection",
          "name": "3. Need Help Deciding",
          "fields": [
            {
              "key": "helpTitle",
              "max": 120
            },
            {
              "key": "helpText",
              "max": 300
            },
            {
              "key": "helpLinkLabel",
              "max": 80
            },
            {
              "key": "helpLinkHref"
            }
          ],
          "items": null
        }
      ]
    }
  },
  "donateHealthCamps": {
    "title": "Donate: Health Camps",
    "path": "/donate/health-camps",
    "sections": {
      "hero": {
        "isActive": true,
        "category": "Health & Holistic Wellness",
        "title": "Health Camps",
        "subtitle": "A check-up close to home can make it easier to take that first step. Support community camps and basic screening.",
        "heroImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073053/site_pages/defaults/donate/missions/health-camps-hero.webp",
        "heroImageAlt": "Health Camps – illustrative image"
      },
      "supportSection": {
        "isActive": true,
        "supportEyebrow": "Support this mission",
        "supportHeading": "Choose where your donation can help.",
        "supportNote": "Pick one activity and choose an amount that works for you.",
        "pointsLabel": "What your donation can support",
        "items": [
          {
            "title": "Basic health screening",
            "amount": "",
            "description": "Support basic checks and screening supplies at community health camps.",
            "point1": "Blood pressure checks and basic screening",
            "point2": "Essential supplies used at the camp",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073051/site_pages/defaults/donate/missions/health-camps-1.webp",
            "imageAlt": "Basic health screening",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Camp setup and outreach",
            "amount": "",
            "description": "Help with the materials and coordination that bring health camps closer to local communities.",
            "point1": "Camp supplies and a space for assessments",
            "point2": "Community outreach and volunteer coordination",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073052/site_pages/defaults/donate/missions/health-camps-2.webp",
            "imageAlt": "Camp setup and outreach",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Health awareness",
            "amount": "",
            "description": "Support educational materials and practical sessions on healthy routines and preventive care.",
            "point1": "Simple wellness guides and handouts",
            "point2": "Group discussions on healthy routines",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073053/site_pages/defaults/donate/missions/health-camps-3.webp",
            "imageAlt": "Health awareness",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          }
        ]
      },
      "helpSection": {
        "isActive": true,
        "helpTitle": "Need help deciding?",
        "helpText": "Ask us about the mission or other ways to give.",
        "helpLinkLabel": "Ask the Trust",
        "helpLinkHref": "/contact"
      }
    },
    "seo": {
      "metaTitle": "Health Camps | Donate | Namo Gange Trust",
      "metaDescription": "A check-up close to home can make it easier to take that first step. Support community camps and basic screening.",
      "metaKeywords": "Health Camps, Health & Holistic Wellness, Namo Gange Trust, donate",
      "canonicalUrl": "/donate/health-camps",
      "ogTitle": "Health Camps | Donate | Namo Gange Trust",
      "ogDescription": "A check-up close to home can make it easier to take that first step. Support community camps and basic screening.",
      "ogImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073053/site_pages/defaults/donate/missions/health-camps-hero.webp",
      "h1Tag": "Health Camps",
      "breadcrumbName": "Health Camps",
      "robotsIndex": true,
      "robotsFollow": true,
      "schemaMarkup": "",
      "canonicalTag": "",
      "openGraphTags": ""
    },
    "definition": {
      "key": "donateHealthCamps",
      "title": "Donate: Health Camps",
      "path": "/donate/health-camps",
      "sections": [
        {
          "key": "hero",
          "name": "1. Hero Banner",
          "fields": [
            {
              "key": "category",
              "max": 80
            },
            {
              "key": "title",
              "required": true,
              "max": 120
            },
            {
              "key": "subtitle",
              "max": 400
            },
            {
              "key": "heroImage"
            },
            {
              "key": "heroImageAlt",
              "max": 200
            }
          ],
          "items": null
        },
        {
          "key": "supportSection",
          "name": "2. Support Activities",
          "fields": [
            {
              "key": "supportEyebrow",
              "max": 80
            },
            {
              "key": "supportHeading",
              "required": true,
              "max": 160
            },
            {
              "key": "supportNote",
              "max": 400
            },
            {
              "key": "pointsLabel",
              "max": 100
            }
          ],
          "items": {
            "label": "Activity card",
            "addLabel": "Add activity card",
            "canAdd": true,
            "max": 8,
            "fields": [
              {
                "key": "title",
                "required": true,
                "max": 120
              },
              {
                "key": "amount",
                "max": 20
              },
              {
                "key": "description",
                "max": 400
              },
              {
                "key": "point1",
                "max": 160
              },
              {
                "key": "point2",
                "max": 160
              },
              {
                "key": "point3",
                "max": 160
              },
              {
                "key": "point4",
                "max": 160
              },
              {
                "key": "image"
              },
              {
                "key": "imageAlt",
                "max": 200
              },
              {
                "key": "buttonLabel",
                "max": 60
              },
              {
                "key": "buttonHref"
              }
            ]
          }
        },
        {
          "key": "helpSection",
          "name": "3. Need Help Deciding",
          "fields": [
            {
              "key": "helpTitle",
              "max": 120
            },
            {
              "key": "helpText",
              "max": 300
            },
            {
              "key": "helpLinkLabel",
              "max": 80
            },
            {
              "key": "helpLinkHref"
            }
          ],
          "items": null
        }
      ]
    }
  },
  "donateArogyaSangoshthi": {
    "title": "Donate: Arogya Sangoshthi",
    "path": "/donate/arogya-sangoshthi",
    "sections": {
      "hero": {
        "isActive": true,
        "category": "Health & Holistic Wellness",
        "title": "Arogya Sangoshthi",
        "subtitle": "Help bring people and practitioners together to share knowledge about health and holistic wellness.",
        "heroImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073032/site_pages/defaults/donate/missions/arogya-sangoshthi-hero.webp",
        "heroImageAlt": "Arogya Sangoshthi – illustrative image"
      },
      "supportSection": {
        "isActive": true,
        "supportEyebrow": "Support this mission",
        "supportHeading": "Choose where your donation can help.",
        "supportNote": "Pick one activity and choose an amount that works for you.",
        "pointsLabel": "What your donation can support",
        "items": [
          {
            "title": "Community learning sessions",
            "amount": "",
            "description": "Support talks and conversations that make wellness topics easier to understand.",
            "point1": "Speaker sessions on health and wellness",
            "point2": "Practical discussions for participants",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073030/site_pages/defaults/donate/missions/arogya-sangoshthi-1.webp",
            "imageAlt": "Community learning sessions",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Educational materials",
            "amount": "",
            "description": "Help prepare simple guides and resources for attendees to take away.",
            "point1": "Easy-to-read guides and handouts",
            "point2": "Take-home session resources",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073031/site_pages/defaults/donate/missions/arogya-sangoshthi-2.webp",
            "imageAlt": "Educational materials",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Community outreach",
            "amount": "",
            "description": "Support outreach and coordination so more people can find and attend sessions.",
            "point1": "Local invitations and participant information",
            "point2": "Support for outreach coordination",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073032/site_pages/defaults/donate/missions/arogya-sangoshthi-3.webp",
            "imageAlt": "Community outreach",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          }
        ]
      },
      "helpSection": {
        "isActive": true,
        "helpTitle": "Need help deciding?",
        "helpText": "Ask us about the mission or other ways to give.",
        "helpLinkLabel": "Ask the Trust",
        "helpLinkHref": "/contact"
      }
    },
    "seo": {
      "metaTitle": "Arogya Sangoshthi | Donate | Namo Gange Trust",
      "metaDescription": "Help bring people and practitioners together to share knowledge about health and holistic wellness.",
      "metaKeywords": "Arogya Sangoshthi, Health & Holistic Wellness, Namo Gange Trust, donate",
      "canonicalUrl": "/donate/arogya-sangoshthi",
      "ogTitle": "Arogya Sangoshthi | Donate | Namo Gange Trust",
      "ogDescription": "Help bring people and practitioners together to share knowledge about health and holistic wellness.",
      "ogImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073032/site_pages/defaults/donate/missions/arogya-sangoshthi-hero.webp",
      "h1Tag": "Arogya Sangoshthi",
      "breadcrumbName": "Arogya Sangoshthi",
      "robotsIndex": true,
      "robotsFollow": true,
      "schemaMarkup": "",
      "canonicalTag": "",
      "openGraphTags": ""
    },
    "definition": {
      "key": "donateArogyaSangoshthi",
      "title": "Donate: Arogya Sangoshthi",
      "path": "/donate/arogya-sangoshthi",
      "sections": [
        {
          "key": "hero",
          "name": "1. Hero Banner",
          "fields": [
            {
              "key": "category",
              "max": 80
            },
            {
              "key": "title",
              "required": true,
              "max": 120
            },
            {
              "key": "subtitle",
              "max": 400
            },
            {
              "key": "heroImage"
            },
            {
              "key": "heroImageAlt",
              "max": 200
            }
          ],
          "items": null
        },
        {
          "key": "supportSection",
          "name": "2. Support Activities",
          "fields": [
            {
              "key": "supportEyebrow",
              "max": 80
            },
            {
              "key": "supportHeading",
              "required": true,
              "max": 160
            },
            {
              "key": "supportNote",
              "max": 400
            },
            {
              "key": "pointsLabel",
              "max": 100
            }
          ],
          "items": {
            "label": "Activity card",
            "addLabel": "Add activity card",
            "canAdd": true,
            "max": 8,
            "fields": [
              {
                "key": "title",
                "required": true,
                "max": 120
              },
              {
                "key": "amount",
                "max": 20
              },
              {
                "key": "description",
                "max": 400
              },
              {
                "key": "point1",
                "max": 160
              },
              {
                "key": "point2",
                "max": 160
              },
              {
                "key": "point3",
                "max": 160
              },
              {
                "key": "point4",
                "max": 160
              },
              {
                "key": "image"
              },
              {
                "key": "imageAlt",
                "max": 200
              },
              {
                "key": "buttonLabel",
                "max": 60
              },
              {
                "key": "buttonHref"
              }
            ]
          }
        },
        {
          "key": "helpSection",
          "name": "3. Need Help Deciding",
          "fields": [
            {
              "key": "helpTitle",
              "max": 120
            },
            {
              "key": "helpText",
              "max": 300
            },
            {
              "key": "helpLinkLabel",
              "max": 80
            },
            {
              "key": "helpLinkHref"
            }
          ],
          "items": null
        }
      ]
    }
  },
  "donateGrandMasterYoga": {
    "title": "Donate: The Grand Master of Yoga",
    "path": "/donate/grand-master-of-yoga",
    "sections": {
      "hero": {
        "isActive": true,
        "category": "Health & Holistic Wellness",
        "title": "The Grand Master of Yoga",
        "subtitle": "Help more people take part in yoga and build the confidence to practise it regularly.",
        "heroImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073050/site_pages/defaults/donate/missions/grand-master-of-yoga-hero.webp",
        "heroImageAlt": "The Grand Master of Yoga – illustrative image"
      },
      "supportSection": {
        "isActive": true,
        "supportEyebrow": "Support this mission",
        "supportHeading": "Choose where your donation can help.",
        "supportNote": "Pick one activity and choose an amount that works for you.",
        "pointsLabel": "What your donation can support",
        "items": [
          {
            "title": "Community yoga participation",
            "amount": "",
            "description": "Help make organised yoga activities easier for participants to join.",
            "point1": "Orientation for yoga participants",
            "point2": "Group practice and participation support",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073048/site_pages/defaults/donate/missions/grand-master-of-yoga-1.webp",
            "imageAlt": "Community yoga participation",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Practice materials",
            "amount": "",
            "description": "Support mats, basic practice materials and participant guides.",
            "point1": "Yoga mats and basic practice equipment",
            "point2": "Simple guides for participants",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073049/site_pages/defaults/donate/missions/grand-master-of-yoga-2.webp",
            "imageAlt": "Practice materials",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Participant coordination",
            "amount": "",
            "description": "Support orientation, scheduling and on-site assistance for participants.",
            "point1": "Scheduling and registration assistance",
            "point2": "On-site volunteer support",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073050/site_pages/defaults/donate/missions/grand-master-of-yoga-3.webp",
            "imageAlt": "Participant coordination",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          }
        ]
      },
      "helpSection": {
        "isActive": true,
        "helpTitle": "Need help deciding?",
        "helpText": "Ask us about the mission or other ways to give.",
        "helpLinkLabel": "Ask the Trust",
        "helpLinkHref": "/contact"
      }
    },
    "seo": {
      "metaTitle": "The Grand Master of Yoga | Donate | Namo Gange Trust",
      "metaDescription": "Help more people take part in yoga and build the confidence to practise it regularly.",
      "metaKeywords": "The Grand Master of Yoga, Health & Holistic Wellness, Namo Gange Trust, donate",
      "canonicalUrl": "/donate/grand-master-of-yoga",
      "ogTitle": "The Grand Master of Yoga | Donate | Namo Gange Trust",
      "ogDescription": "Help more people take part in yoga and build the confidence to practise it regularly.",
      "ogImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073050/site_pages/defaults/donate/missions/grand-master-of-yoga-hero.webp",
      "h1Tag": "The Grand Master of Yoga",
      "breadcrumbName": "The Grand Master of Yoga",
      "robotsIndex": true,
      "robotsFollow": true,
      "schemaMarkup": "",
      "canonicalTag": "",
      "openGraphTags": ""
    },
    "definition": {
      "key": "donateGrandMasterYoga",
      "title": "Donate: The Grand Master of Yoga",
      "path": "/donate/grand-master-of-yoga",
      "sections": [
        {
          "key": "hero",
          "name": "1. Hero Banner",
          "fields": [
            {
              "key": "category",
              "max": 80
            },
            {
              "key": "title",
              "required": true,
              "max": 120
            },
            {
              "key": "subtitle",
              "max": 400
            },
            {
              "key": "heroImage"
            },
            {
              "key": "heroImageAlt",
              "max": 200
            }
          ],
          "items": null
        },
        {
          "key": "supportSection",
          "name": "2. Support Activities",
          "fields": [
            {
              "key": "supportEyebrow",
              "max": 80
            },
            {
              "key": "supportHeading",
              "required": true,
              "max": 160
            },
            {
              "key": "supportNote",
              "max": 400
            },
            {
              "key": "pointsLabel",
              "max": 100
            }
          ],
          "items": {
            "label": "Activity card",
            "addLabel": "Add activity card",
            "canAdd": true,
            "max": 8,
            "fields": [
              {
                "key": "title",
                "required": true,
                "max": 120
              },
              {
                "key": "amount",
                "max": 20
              },
              {
                "key": "description",
                "max": 400
              },
              {
                "key": "point1",
                "max": 160
              },
              {
                "key": "point2",
                "max": 160
              },
              {
                "key": "point3",
                "max": 160
              },
              {
                "key": "point4",
                "max": 160
              },
              {
                "key": "image"
              },
              {
                "key": "imageAlt",
                "max": 200
              },
              {
                "key": "buttonLabel",
                "max": 60
              },
              {
                "key": "buttonHref"
              }
            ]
          }
        },
        {
          "key": "helpSection",
          "name": "3. Need Help Deciding",
          "fields": [
            {
              "key": "helpTitle",
              "max": 120
            },
            {
              "key": "helpText",
              "max": 300
            },
            {
              "key": "helpLinkLabel",
              "max": 80
            },
            {
              "key": "helpLinkHref"
            }
          ],
          "items": null
        }
      ]
    }
  },
  "donateAyuryujam": {
    "title": "Donate: Ayuryujam",
    "path": "/donate/ayuryujam",
    "sections": {
      "hero": {
        "isActive": true,
        "category": "Health & Holistic Wellness",
        "title": "Ayuryujam",
        "subtitle": "Ask how your donation can support Ayuryujam and the Trust’s work in Ayurveda and yoga.",
        "heroImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073038/site_pages/defaults/donate/missions/ayuryujam-hero.webp",
        "heroImageAlt": "Ayuryujam – illustrative image"
      },
      "supportSection": {
        "isActive": true,
        "supportEyebrow": "Support this mission",
        "supportHeading": "Choose where your donation can help.",
        "supportNote": "Pick one activity and choose an amount that works for you.",
        "pointsLabel": "What your donation can support",
        "items": [
          {
            "title": "Ayurveda awareness",
            "amount": "",
            "description": "Help prepare easy-to-understand resources introducing Ayurveda and everyday wellness.",
            "point1": "Introductory learning resources",
            "point2": "Handouts on daily wellness habits",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073036/site_pages/defaults/donate/missions/ayuryujam-1.webp",
            "imageAlt": "Ayurveda awareness",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Yoga learning sessions",
            "amount": "",
            "description": "Support introductory sessions on yoga and mindful routines.",
            "point1": "Instruction and guided group practice",
            "point2": "Basic materials for introductory sessions",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073037/site_pages/defaults/donate/missions/ayuryujam-2.webp",
            "imageAlt": "Yoga learning sessions",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Community outreach",
            "amount": "",
            "description": "Help share programme information and bring local groups together for learning activities.",
            "point1": "Local programme information",
            "point2": "Coordination with community groups",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073037/site_pages/defaults/donate/missions/ayuryujam-3.webp",
            "imageAlt": "Community outreach",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          }
        ]
      },
      "helpSection": {
        "isActive": true,
        "helpTitle": "Need help deciding?",
        "helpText": "Ask us about the mission or other ways to give.",
        "helpLinkLabel": "Ask the Trust",
        "helpLinkHref": "/contact"
      }
    },
    "seo": {
      "metaTitle": "Ayuryujam | Donate | Namo Gange Trust",
      "metaDescription": "Ask how your donation can support Ayuryujam and the Trust’s work in Ayurveda and yoga.",
      "metaKeywords": "Ayuryujam, Health & Holistic Wellness, Namo Gange Trust, donate",
      "canonicalUrl": "/donate/ayuryujam",
      "ogTitle": "Ayuryujam | Donate | Namo Gange Trust",
      "ogDescription": "Ask how your donation can support Ayuryujam and the Trust’s work in Ayurveda and yoga.",
      "ogImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073038/site_pages/defaults/donate/missions/ayuryujam-hero.webp",
      "h1Tag": "Ayuryujam",
      "breadcrumbName": "Ayuryujam",
      "robotsIndex": true,
      "robotsFollow": true,
      "schemaMarkup": "",
      "canonicalTag": "",
      "openGraphTags": ""
    },
    "definition": {
      "key": "donateAyuryujam",
      "title": "Donate: Ayuryujam",
      "path": "/donate/ayuryujam",
      "sections": [
        {
          "key": "hero",
          "name": "1. Hero Banner",
          "fields": [
            {
              "key": "category",
              "max": 80
            },
            {
              "key": "title",
              "required": true,
              "max": 120
            },
            {
              "key": "subtitle",
              "max": 400
            },
            {
              "key": "heroImage"
            },
            {
              "key": "heroImageAlt",
              "max": 200
            }
          ],
          "items": null
        },
        {
          "key": "supportSection",
          "name": "2. Support Activities",
          "fields": [
            {
              "key": "supportEyebrow",
              "max": 80
            },
            {
              "key": "supportHeading",
              "required": true,
              "max": 160
            },
            {
              "key": "supportNote",
              "max": 400
            },
            {
              "key": "pointsLabel",
              "max": 100
            }
          ],
          "items": {
            "label": "Activity card",
            "addLabel": "Add activity card",
            "canAdd": true,
            "max": 8,
            "fields": [
              {
                "key": "title",
                "required": true,
                "max": 120
              },
              {
                "key": "amount",
                "max": 20
              },
              {
                "key": "description",
                "max": 400
              },
              {
                "key": "point1",
                "max": 160
              },
              {
                "key": "point2",
                "max": 160
              },
              {
                "key": "point3",
                "max": 160
              },
              {
                "key": "point4",
                "max": 160
              },
              {
                "key": "image"
              },
              {
                "key": "imageAlt",
                "max": 200
              },
              {
                "key": "buttonLabel",
                "max": 60
              },
              {
                "key": "buttonHref"
              }
            ]
          }
        },
        {
          "key": "helpSection",
          "name": "3. Need Help Deciding",
          "fields": [
            {
              "key": "helpTitle",
              "max": 120
            },
            {
              "key": "helpText",
              "max": 300
            },
            {
              "key": "helpLinkLabel",
              "max": 80
            },
            {
              "key": "helpLinkHref"
            }
          ],
          "items": null
        }
      ]
    }
  },
  "donateAyushMitra": {
    "title": "Donate: Ayush Mitra",
    "path": "/donate/ayush-mitra",
    "sections": {
      "hero": {
        "isActive": true,
        "category": "Health & Holistic Wellness",
        "title": "Ayush Mitra",
        "subtitle": "Enquire about supporting AYUSH awareness and community outreach through Ayush Mitra.",
        "heroImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073041/site_pages/defaults/donate/missions/ayush-mitra-hero.webp",
        "heroImageAlt": "Ayush Mitra – illustrative image"
      },
      "supportSection": {
        "isActive": true,
        "supportEyebrow": "Support this mission",
        "supportHeading": "Choose where your donation can help.",
        "supportNote": "Pick one activity and choose an amount that works for you.",
        "pointsLabel": "What your donation can support",
        "items": [
          {
            "title": "AYUSH awareness materials",
            "amount": "",
            "description": "Support accessible leaflets and learning resources about AYUSH.",
            "point1": "Easy-to-read leaflets",
            "point2": "Take-home materials introducing AYUSH",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073039/site_pages/defaults/donate/missions/ayush-mitra-1.webp",
            "imageAlt": "AYUSH awareness materials",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Community orientation",
            "amount": "",
            "description": "Help organise outreach sessions that explain available AYUSH resources.",
            "point1": "Local awareness and orientation sessions",
            "point2": "Materials for group learning",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073039/site_pages/defaults/donate/missions/ayush-mitra-2.webp",
            "imageAlt": "Community orientation",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Volunteer resources",
            "amount": "",
            "description": "Support the materials volunteers use to guide participants during outreach.",
            "point1": "Field guides and activity materials",
            "point2": "Resources for volunteers at sessions",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073040/site_pages/defaults/donate/missions/ayush-mitra-3.webp",
            "imageAlt": "Volunteer resources",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          }
        ]
      },
      "helpSection": {
        "isActive": true,
        "helpTitle": "Need help deciding?",
        "helpText": "Ask us about the mission or other ways to give.",
        "helpLinkLabel": "Ask the Trust",
        "helpLinkHref": "/contact"
      }
    },
    "seo": {
      "metaTitle": "Ayush Mitra | Donate | Namo Gange Trust",
      "metaDescription": "Enquire about supporting AYUSH awareness and community outreach through Ayush Mitra.",
      "metaKeywords": "Ayush Mitra, Health & Holistic Wellness, Namo Gange Trust, donate",
      "canonicalUrl": "/donate/ayush-mitra",
      "ogTitle": "Ayush Mitra | Donate | Namo Gange Trust",
      "ogDescription": "Enquire about supporting AYUSH awareness and community outreach through Ayush Mitra.",
      "ogImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073041/site_pages/defaults/donate/missions/ayush-mitra-hero.webp",
      "h1Tag": "Ayush Mitra",
      "breadcrumbName": "Ayush Mitra",
      "robotsIndex": true,
      "robotsFollow": true,
      "schemaMarkup": "",
      "canonicalTag": "",
      "openGraphTags": ""
    },
    "definition": {
      "key": "donateAyushMitra",
      "title": "Donate: Ayush Mitra",
      "path": "/donate/ayush-mitra",
      "sections": [
        {
          "key": "hero",
          "name": "1. Hero Banner",
          "fields": [
            {
              "key": "category",
              "max": 80
            },
            {
              "key": "title",
              "required": true,
              "max": 120
            },
            {
              "key": "subtitle",
              "max": 400
            },
            {
              "key": "heroImage"
            },
            {
              "key": "heroImageAlt",
              "max": 200
            }
          ],
          "items": null
        },
        {
          "key": "supportSection",
          "name": "2. Support Activities",
          "fields": [
            {
              "key": "supportEyebrow",
              "max": 80
            },
            {
              "key": "supportHeading",
              "required": true,
              "max": 160
            },
            {
              "key": "supportNote",
              "max": 400
            },
            {
              "key": "pointsLabel",
              "max": 100
            }
          ],
          "items": {
            "label": "Activity card",
            "addLabel": "Add activity card",
            "canAdd": true,
            "max": 8,
            "fields": [
              {
                "key": "title",
                "required": true,
                "max": 120
              },
              {
                "key": "amount",
                "max": 20
              },
              {
                "key": "description",
                "max": 400
              },
              {
                "key": "point1",
                "max": 160
              },
              {
                "key": "point2",
                "max": 160
              },
              {
                "key": "point3",
                "max": 160
              },
              {
                "key": "point4",
                "max": 160
              },
              {
                "key": "image"
              },
              {
                "key": "imageAlt",
                "max": 200
              },
              {
                "key": "buttonLabel",
                "max": 60
              },
              {
                "key": "buttonHref"
              }
            ]
          }
        },
        {
          "key": "helpSection",
          "name": "3. Need Help Deciding",
          "fields": [
            {
              "key": "helpTitle",
              "max": 120
            },
            {
              "key": "helpText",
              "max": 300
            },
            {
              "key": "helpLinkLabel",
              "max": 80
            },
            {
              "key": "helpLinkHref"
            }
          ],
          "items": null
        }
      ]
    }
  },
  "donateArogyaFilmFestival": {
    "title": "Donate: Arogya Film Festival",
    "path": "/donate/arogya-film-festival",
    "sections": {
      "hero": {
        "isActive": true,
        "category": "Health & Holistic Wellness",
        "title": "Arogya Film Festival",
        "subtitle": "Help the Trust use film to start conversations on health and wellness.",
        "heroImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073029/site_pages/defaults/donate/missions/arogya-film-festival-hero.webp",
        "heroImageAlt": "Arogya Film Festival – illustrative image"
      },
      "supportSection": {
        "isActive": true,
        "supportEyebrow": "Support this mission",
        "supportHeading": "Choose where your donation can help.",
        "supportNote": "Pick one activity and choose an amount that works for you.",
        "pointsLabel": "What your donation can support",
        "items": [
          {
            "title": "Community film screenings",
            "amount": "",
            "description": "Help make screenings about health and wellness available to community audiences.",
            "point1": "Venue and screening arrangements",
            "point2": "Basic audio-visual setup",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073027/site_pages/defaults/donate/missions/arogya-film-festival-1.webp",
            "imageAlt": "Community film screenings",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Discussion sessions",
            "amount": "",
            "description": "Support guided conversations where viewers can reflect on a film’s themes.",
            "point1": "Facilitated conversations after screenings",
            "point2": "Discussion prompts and learning materials",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073028/site_pages/defaults/donate/missions/arogya-film-festival-2.webp",
            "imageAlt": "Discussion sessions",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Screening access and outreach",
            "amount": "",
            "description": "Help community audiences find screenings and take part.",
            "point1": "Community invitations and programme information",
            "point2": "On-site audience assistance",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073028/site_pages/defaults/donate/missions/arogya-film-festival-3.webp",
            "imageAlt": "Screening access and outreach",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          }
        ]
      },
      "helpSection": {
        "isActive": true,
        "helpTitle": "Need help deciding?",
        "helpText": "Ask us about the mission or other ways to give.",
        "helpLinkLabel": "Ask the Trust",
        "helpLinkHref": "/contact"
      }
    },
    "seo": {
      "metaTitle": "Arogya Film Festival | Donate | Namo Gange Trust",
      "metaDescription": "Help the Trust use film to start conversations on health and wellness.",
      "metaKeywords": "Arogya Film Festival, Health & Holistic Wellness, Namo Gange Trust, donate",
      "canonicalUrl": "/donate/arogya-film-festival",
      "ogTitle": "Arogya Film Festival | Donate | Namo Gange Trust",
      "ogDescription": "Help the Trust use film to start conversations on health and wellness.",
      "ogImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073029/site_pages/defaults/donate/missions/arogya-film-festival-hero.webp",
      "h1Tag": "Arogya Film Festival",
      "breadcrumbName": "Arogya Film Festival",
      "robotsIndex": true,
      "robotsFollow": true,
      "schemaMarkup": "",
      "canonicalTag": "",
      "openGraphTags": ""
    },
    "definition": {
      "key": "donateArogyaFilmFestival",
      "title": "Donate: Arogya Film Festival",
      "path": "/donate/arogya-film-festival",
      "sections": [
        {
          "key": "hero",
          "name": "1. Hero Banner",
          "fields": [
            {
              "key": "category",
              "max": 80
            },
            {
              "key": "title",
              "required": true,
              "max": 120
            },
            {
              "key": "subtitle",
              "max": 400
            },
            {
              "key": "heroImage"
            },
            {
              "key": "heroImageAlt",
              "max": 200
            }
          ],
          "items": null
        },
        {
          "key": "supportSection",
          "name": "2. Support Activities",
          "fields": [
            {
              "key": "supportEyebrow",
              "max": 80
            },
            {
              "key": "supportHeading",
              "required": true,
              "max": 160
            },
            {
              "key": "supportNote",
              "max": 400
            },
            {
              "key": "pointsLabel",
              "max": 100
            }
          ],
          "items": {
            "label": "Activity card",
            "addLabel": "Add activity card",
            "canAdd": true,
            "max": 8,
            "fields": [
              {
                "key": "title",
                "required": true,
                "max": 120
              },
              {
                "key": "amount",
                "max": 20
              },
              {
                "key": "description",
                "max": 400
              },
              {
                "key": "point1",
                "max": 160
              },
              {
                "key": "point2",
                "max": 160
              },
              {
                "key": "point3",
                "max": 160
              },
              {
                "key": "point4",
                "max": 160
              },
              {
                "key": "image"
              },
              {
                "key": "imageAlt",
                "max": 200
              },
              {
                "key": "buttonLabel",
                "max": 60
              },
              {
                "key": "buttonHref"
              }
            ]
          }
        },
        {
          "key": "helpSection",
          "name": "3. Need Help Deciding",
          "fields": [
            {
              "key": "helpTitle",
              "max": 120
            },
            {
              "key": "helpText",
              "max": 300
            },
            {
              "key": "helpLinkLabel",
              "max": 80
            },
            {
              "key": "helpLinkHref"
            }
          ],
          "items": null
        }
      ]
    }
  },
  "donateAviralGanga": {
    "title": "Donate: Aviral Ganga",
    "path": "/donate/aviral-ganga",
    "sections": {
      "hero": {
        "isActive": true,
        "category": "Nature & Environment",
        "title": "Aviral Ganga",
        "subtitle": "Help protect the Ganga through conservation awareness and community-led action along the river.",
        "heroImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073035/site_pages/defaults/donate/missions/aviral-ganga-hero.webp",
        "heroImageAlt": "Aviral Ganga – illustrative image"
      },
      "supportSection": {
        "isActive": true,
        "supportEyebrow": "Support this mission",
        "supportHeading": "Choose where your donation can help.",
        "supportNote": "Pick one activity and choose an amount that works for you.",
        "pointsLabel": "What your donation can support",
        "items": [
          {
            "title": "Riverbank clean-up",
            "amount": "",
            "description": "Support supplies and coordination for volunteer-led clean-ups.",
            "point1": "Gloves, bags and litter collection tools",
            "point2": "Coordination for riverbank clean-up drives",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073033/site_pages/defaults/donate/missions/aviral-ganga-1.webp",
            "imageAlt": "Riverbank clean-up",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "River conservation awareness",
            "amount": "",
            "description": "Help communities learn how everyday actions affect the river.",
            "point1": "Resources for community awareness sessions",
            "point2": "Educational materials on river conservation",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073034/site_pages/defaults/donate/missions/aviral-ganga-2.webp",
            "imageAlt": "River conservation awareness",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Volunteer support",
            "amount": "",
            "description": "Support materials and logistics for community river conservation activities.",
            "point1": "Volunteer orientation and field supplies",
            "point2": "Logistics for group activities",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073034/site_pages/defaults/donate/missions/aviral-ganga-3.webp",
            "imageAlt": "Volunteer support",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          }
        ]
      },
      "helpSection": {
        "isActive": true,
        "helpTitle": "Need help deciding?",
        "helpText": "Ask us about the mission or other ways to give.",
        "helpLinkLabel": "Ask the Trust",
        "helpLinkHref": "/contact"
      }
    },
    "seo": {
      "metaTitle": "Aviral Ganga | Donate | Namo Gange Trust",
      "metaDescription": "Help protect the Ganga through conservation awareness and community-led action along the river.",
      "metaKeywords": "Aviral Ganga, Nature & Environment, Namo Gange Trust, donate",
      "canonicalUrl": "/donate/aviral-ganga",
      "ogTitle": "Aviral Ganga | Donate | Namo Gange Trust",
      "ogDescription": "Help protect the Ganga through conservation awareness and community-led action along the river.",
      "ogImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073035/site_pages/defaults/donate/missions/aviral-ganga-hero.webp",
      "h1Tag": "Aviral Ganga",
      "breadcrumbName": "Aviral Ganga",
      "robotsIndex": true,
      "robotsFollow": true,
      "schemaMarkup": "",
      "canonicalTag": "",
      "openGraphTags": ""
    },
    "definition": {
      "key": "donateAviralGanga",
      "title": "Donate: Aviral Ganga",
      "path": "/donate/aviral-ganga",
      "sections": [
        {
          "key": "hero",
          "name": "1. Hero Banner",
          "fields": [
            {
              "key": "category",
              "max": 80
            },
            {
              "key": "title",
              "required": true,
              "max": 120
            },
            {
              "key": "subtitle",
              "max": 400
            },
            {
              "key": "heroImage"
            },
            {
              "key": "heroImageAlt",
              "max": 200
            }
          ],
          "items": null
        },
        {
          "key": "supportSection",
          "name": "2. Support Activities",
          "fields": [
            {
              "key": "supportEyebrow",
              "max": 80
            },
            {
              "key": "supportHeading",
              "required": true,
              "max": 160
            },
            {
              "key": "supportNote",
              "max": 400
            },
            {
              "key": "pointsLabel",
              "max": 100
            }
          ],
          "items": {
            "label": "Activity card",
            "addLabel": "Add activity card",
            "canAdd": true,
            "max": 8,
            "fields": [
              {
                "key": "title",
                "required": true,
                "max": 120
              },
              {
                "key": "amount",
                "max": 20
              },
              {
                "key": "description",
                "max": 400
              },
              {
                "key": "point1",
                "max": 160
              },
              {
                "key": "point2",
                "max": 160
              },
              {
                "key": "point3",
                "max": 160
              },
              {
                "key": "point4",
                "max": 160
              },
              {
                "key": "image"
              },
              {
                "key": "imageAlt",
                "max": 200
              },
              {
                "key": "buttonLabel",
                "max": 60
              },
              {
                "key": "buttonHref"
              }
            ]
          }
        },
        {
          "key": "helpSection",
          "name": "3. Need Help Deciding",
          "fields": [
            {
              "key": "helpTitle",
              "max": 120
            },
            {
              "key": "helpText",
              "max": 300
            },
            {
              "key": "helpLinkLabel",
              "max": 80
            },
            {
              "key": "helpLinkHref"
            }
          ],
          "items": null
        }
      ]
    }
  },
  "donateSwachhSwasthBharat": {
    "title": "Donate: Swachh & Swasth Bharat Sankalp",
    "path": "/donate/swachh-swasth-bharat-sankalp",
    "sections": {
      "hero": {
        "isActive": true,
        "category": "Nature & Environment",
        "title": "Swachh & Swasth Bharat Sankalp",
        "subtitle": "Help communities care for their shared spaces through cleanliness and awareness drives.",
        "heroImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073076/site_pages/defaults/donate/missions/swachh-swasth-bharat-sankalp-hero.webp",
        "heroImageAlt": "Swachh & Swasth Bharat Sankalp – illustrative image"
      },
      "supportSection": {
        "isActive": true,
        "supportEyebrow": "Support this mission",
        "supportHeading": "Choose where your donation can help.",
        "supportNote": "Pick one activity and choose an amount that works for you.",
        "pointsLabel": "What your donation can support",
        "items": [
          {
            "title": "Community clean-up supplies",
            "amount": "",
            "description": "Support gloves, bags and basic tools for clean-up activities.",
            "point1": "Gloves, bags and essential clean-up tools",
            "point2": "Supplies for collecting waste responsibly",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073073/site_pages/defaults/donate/missions/swachh-swasth-bharat-sankalp-1.webp",
            "imageAlt": "Community clean-up supplies",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Hygiene awareness",
            "amount": "",
            "description": "Help share practical information on hygiene and caring for public spaces.",
            "point1": "Simple hygiene guides and posters",
            "point2": "Materials for neighbourhood sessions",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073074/site_pages/defaults/donate/missions/swachh-swasth-bharat-sankalp-2.webp",
            "imageAlt": "Hygiene awareness",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Local clean-up drives",
            "amount": "",
            "description": "Support volunteer coordination and the logistics of local drives.",
            "point1": "Volunteer coordination and local outreach",
            "point2": "Logistics for neighbourhood clean-ups",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073075/site_pages/defaults/donate/missions/swachh-swasth-bharat-sankalp-3.webp",
            "imageAlt": "Local clean-up drives",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          }
        ]
      },
      "helpSection": {
        "isActive": true,
        "helpTitle": "Need help deciding?",
        "helpText": "Ask us about the mission or other ways to give.",
        "helpLinkLabel": "Ask the Trust",
        "helpLinkHref": "/contact"
      }
    },
    "seo": {
      "metaTitle": "Swachh & Swasth Bharat Sankalp | Donate | Namo Gange Trust",
      "metaDescription": "Help communities care for their shared spaces through cleanliness and awareness drives.",
      "metaKeywords": "Swachh & Swasth Bharat Sankalp, Nature & Environment, Namo Gange Trust, donate",
      "canonicalUrl": "/donate/swachh-swasth-bharat-sankalp",
      "ogTitle": "Swachh & Swasth Bharat Sankalp | Donate | Namo Gange Trust",
      "ogDescription": "Help communities care for their shared spaces through cleanliness and awareness drives.",
      "ogImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073076/site_pages/defaults/donate/missions/swachh-swasth-bharat-sankalp-hero.webp",
      "h1Tag": "Swachh & Swasth Bharat Sankalp",
      "breadcrumbName": "Swachh & Swasth Bharat Sankalp",
      "robotsIndex": true,
      "robotsFollow": true,
      "schemaMarkup": "",
      "canonicalTag": "",
      "openGraphTags": ""
    },
    "definition": {
      "key": "donateSwachhSwasthBharat",
      "title": "Donate: Swachh & Swasth Bharat Sankalp",
      "path": "/donate/swachh-swasth-bharat-sankalp",
      "sections": [
        {
          "key": "hero",
          "name": "1. Hero Banner",
          "fields": [
            {
              "key": "category",
              "max": 80
            },
            {
              "key": "title",
              "required": true,
              "max": 120
            },
            {
              "key": "subtitle",
              "max": 400
            },
            {
              "key": "heroImage"
            },
            {
              "key": "heroImageAlt",
              "max": 200
            }
          ],
          "items": null
        },
        {
          "key": "supportSection",
          "name": "2. Support Activities",
          "fields": [
            {
              "key": "supportEyebrow",
              "max": 80
            },
            {
              "key": "supportHeading",
              "required": true,
              "max": 160
            },
            {
              "key": "supportNote",
              "max": 400
            },
            {
              "key": "pointsLabel",
              "max": 100
            }
          ],
          "items": {
            "label": "Activity card",
            "addLabel": "Add activity card",
            "canAdd": true,
            "max": 8,
            "fields": [
              {
                "key": "title",
                "required": true,
                "max": 120
              },
              {
                "key": "amount",
                "max": 20
              },
              {
                "key": "description",
                "max": 400
              },
              {
                "key": "point1",
                "max": 160
              },
              {
                "key": "point2",
                "max": 160
              },
              {
                "key": "point3",
                "max": 160
              },
              {
                "key": "point4",
                "max": 160
              },
              {
                "key": "image"
              },
              {
                "key": "imageAlt",
                "max": 200
              },
              {
                "key": "buttonLabel",
                "max": 60
              },
              {
                "key": "buttonHref"
              }
            ]
          }
        },
        {
          "key": "helpSection",
          "name": "3. Need Help Deciding",
          "fields": [
            {
              "key": "helpTitle",
              "max": 120
            },
            {
              "key": "helpText",
              "max": 300
            },
            {
              "key": "helpLinkLabel",
              "max": 80
            },
            {
              "key": "helpLinkHref"
            }
          ],
          "items": null
        }
      ]
    }
  },
  "donatePlantation": {
    "title": "Donate: Plantation & Conservation",
    "path": "/donate/plantation-conservation",
    "sections": {
      "hero": {
        "isActive": true,
        "category": "Nature & Environment",
        "title": "Plantation & Conservation",
        "subtitle": "Help community volunteers plant and care for saplings that can grow with their neighbourhood.",
        "heroImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073069/site_pages/defaults/donate/missions/plantation-conservation-hero.webp",
        "heroImageAlt": "Plantation & Conservation – illustrative image"
      },
      "supportSection": {
        "isActive": true,
        "supportEyebrow": "Support this mission",
        "supportHeading": "Choose where your donation can help.",
        "supportNote": "Pick one activity and choose an amount that works for you.",
        "pointsLabel": "What your donation can support",
        "items": [
          {
            "title": "Saplings and planting",
            "amount": "",
            "description": "Support saplings, soil and materials for local planting activities.",
            "point1": "Saplings and soil for local planting",
            "point2": "Basic planting tools and materials",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073067/site_pages/defaults/donate/missions/plantation-conservation-1.webp",
            "imageAlt": "Saplings and planting",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Care after planting",
            "amount": "",
            "description": "Help with watering, protection and upkeep after saplings are planted.",
            "point1": "Watering and sapling protection",
            "point2": "Routine care for newly planted trees",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073067/site_pages/defaults/donate/missions/plantation-conservation-2.webp",
            "imageAlt": "Care after planting",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Community conservation",
            "amount": "",
            "description": "Support awareness sessions and volunteer participation in local conservation.",
            "point1": "Conservation learning materials",
            "point2": "Coordination for local volunteer activities",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073068/site_pages/defaults/donate/missions/plantation-conservation-3.webp",
            "imageAlt": "Community conservation",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          }
        ]
      },
      "helpSection": {
        "isActive": true,
        "helpTitle": "Need help deciding?",
        "helpText": "Ask us about the mission or other ways to give.",
        "helpLinkLabel": "Ask the Trust",
        "helpLinkHref": "/contact"
      }
    },
    "seo": {
      "metaTitle": "Plantation & Conservation | Donate | Namo Gange Trust",
      "metaDescription": "Help community volunteers plant and care for saplings that can grow with their neighbourhood.",
      "metaKeywords": "Plantation & Conservation, Nature & Environment, Namo Gange Trust, donate",
      "canonicalUrl": "/donate/plantation-conservation",
      "ogTitle": "Plantation & Conservation | Donate | Namo Gange Trust",
      "ogDescription": "Help community volunteers plant and care for saplings that can grow with their neighbourhood.",
      "ogImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073069/site_pages/defaults/donate/missions/plantation-conservation-hero.webp",
      "h1Tag": "Plantation & Conservation",
      "breadcrumbName": "Plantation & Conservation",
      "robotsIndex": true,
      "robotsFollow": true,
      "schemaMarkup": "",
      "canonicalTag": "",
      "openGraphTags": ""
    },
    "definition": {
      "key": "donatePlantation",
      "title": "Donate: Plantation & Conservation",
      "path": "/donate/plantation-conservation",
      "sections": [
        {
          "key": "hero",
          "name": "1. Hero Banner",
          "fields": [
            {
              "key": "category",
              "max": 80
            },
            {
              "key": "title",
              "required": true,
              "max": 120
            },
            {
              "key": "subtitle",
              "max": 400
            },
            {
              "key": "heroImage"
            },
            {
              "key": "heroImageAlt",
              "max": 200
            }
          ],
          "items": null
        },
        {
          "key": "supportSection",
          "name": "2. Support Activities",
          "fields": [
            {
              "key": "supportEyebrow",
              "max": 80
            },
            {
              "key": "supportHeading",
              "required": true,
              "max": 160
            },
            {
              "key": "supportNote",
              "max": 400
            },
            {
              "key": "pointsLabel",
              "max": 100
            }
          ],
          "items": {
            "label": "Activity card",
            "addLabel": "Add activity card",
            "canAdd": true,
            "max": 8,
            "fields": [
              {
                "key": "title",
                "required": true,
                "max": 120
              },
              {
                "key": "amount",
                "max": 20
              },
              {
                "key": "description",
                "max": 400
              },
              {
                "key": "point1",
                "max": 160
              },
              {
                "key": "point2",
                "max": 160
              },
              {
                "key": "point3",
                "max": 160
              },
              {
                "key": "point4",
                "max": 160
              },
              {
                "key": "image"
              },
              {
                "key": "imageAlt",
                "max": 200
              },
              {
                "key": "buttonLabel",
                "max": 60
              },
              {
                "key": "buttonHref"
              }
            ]
          }
        },
        {
          "key": "helpSection",
          "name": "3. Need Help Deciding",
          "fields": [
            {
              "key": "helpTitle",
              "max": 120
            },
            {
              "key": "helpText",
              "max": 300
            },
            {
              "key": "helpLinkLabel",
              "max": 80
            },
            {
              "key": "helpLinkHref"
            }
          ],
          "items": null
        }
      ]
    }
  },
  "donateRangshala": {
    "title": "Donate: Bachchon Ki Rangshala",
    "path": "/donate/bachchon-ki-rangshala",
    "sections": {
      "hero": {
        "isActive": true,
        "category": "Kala & Sanskriti",
        "title": "Bachchon Ki Rangshala",
        "subtitle": "Give children time and materials to explore art and learn traditional techniques with a mentor.",
        "heroImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073044/site_pages/defaults/donate/missions/bachchon-ki-rangshala-hero.webp",
        "heroImageAlt": "Bachchon Ki Rangshala – illustrative image"
      },
      "supportSection": {
        "isActive": true,
        "supportEyebrow": "Support this mission",
        "supportHeading": "Choose where your donation can help.",
        "supportNote": "Pick one activity and choose an amount that works for you.",
        "pointsLabel": "What your donation can support",
        "items": [
          {
            "title": "Children’s art materials",
            "amount": "",
            "description": "Support paper, colours and craft materials for children’s creative activities.",
            "point1": "Paper, colours and craft supplies",
            "point2": "Shared materials for hands-on activities",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073042/site_pages/defaults/donate/missions/bachchon-ki-rangshala-1.webp",
            "imageAlt": "Children’s art materials",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Mentor-led workshops",
            "amount": "",
            "description": "Help children learn and practise art with a mentor.",
            "point1": "Art sessions guided by mentors",
            "point2": "Practice supplies for children",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073042/site_pages/defaults/donate/missions/bachchon-ki-rangshala-2.webp",
            "imageAlt": "Mentor-led workshops",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Community art sessions",
            "amount": "",
            "description": "Support local sessions that give children a place to create and share their work.",
            "point1": "Local venue and workshop setup",
            "point2": "Coordination with families and groups",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073043/site_pages/defaults/donate/missions/bachchon-ki-rangshala-3.webp",
            "imageAlt": "Community art sessions",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          }
        ]
      },
      "helpSection": {
        "isActive": true,
        "helpTitle": "Need help deciding?",
        "helpText": "Ask us about the mission or other ways to give.",
        "helpLinkLabel": "Ask the Trust",
        "helpLinkHref": "/contact"
      }
    },
    "seo": {
      "metaTitle": "Bachchon Ki Rangshala | Donate | Namo Gange Trust",
      "metaDescription": "Give children time and materials to explore art and learn traditional techniques with a mentor.",
      "metaKeywords": "Bachchon Ki Rangshala, Kala & Sanskriti, Namo Gange Trust, donate",
      "canonicalUrl": "/donate/bachchon-ki-rangshala",
      "ogTitle": "Bachchon Ki Rangshala | Donate | Namo Gange Trust",
      "ogDescription": "Give children time and materials to explore art and learn traditional techniques with a mentor.",
      "ogImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073044/site_pages/defaults/donate/missions/bachchon-ki-rangshala-hero.webp",
      "h1Tag": "Bachchon Ki Rangshala",
      "breadcrumbName": "Bachchon Ki Rangshala",
      "robotsIndex": true,
      "robotsFollow": true,
      "schemaMarkup": "",
      "canonicalTag": "",
      "openGraphTags": ""
    },
    "definition": {
      "key": "donateRangshala",
      "title": "Donate: Bachchon Ki Rangshala",
      "path": "/donate/bachchon-ki-rangshala",
      "sections": [
        {
          "key": "hero",
          "name": "1. Hero Banner",
          "fields": [
            {
              "key": "category",
              "max": 80
            },
            {
              "key": "title",
              "required": true,
              "max": 120
            },
            {
              "key": "subtitle",
              "max": 400
            },
            {
              "key": "heroImage"
            },
            {
              "key": "heroImageAlt",
              "max": 200
            }
          ],
          "items": null
        },
        {
          "key": "supportSection",
          "name": "2. Support Activities",
          "fields": [
            {
              "key": "supportEyebrow",
              "max": 80
            },
            {
              "key": "supportHeading",
              "required": true,
              "max": 160
            },
            {
              "key": "supportNote",
              "max": 400
            },
            {
              "key": "pointsLabel",
              "max": 100
            }
          ],
          "items": {
            "label": "Activity card",
            "addLabel": "Add activity card",
            "canAdd": true,
            "max": 8,
            "fields": [
              {
                "key": "title",
                "required": true,
                "max": 120
              },
              {
                "key": "amount",
                "max": 20
              },
              {
                "key": "description",
                "max": 400
              },
              {
                "key": "point1",
                "max": 160
              },
              {
                "key": "point2",
                "max": 160
              },
              {
                "key": "point3",
                "max": 160
              },
              {
                "key": "point4",
                "max": 160
              },
              {
                "key": "image"
              },
              {
                "key": "imageAlt",
                "max": 200
              },
              {
                "key": "buttonLabel",
                "max": 60
              },
              {
                "key": "buttonHref"
              }
            ]
          }
        },
        {
          "key": "helpSection",
          "name": "3. Need Help Deciding",
          "fields": [
            {
              "key": "helpTitle",
              "max": 120
            },
            {
              "key": "helpText",
              "max": 300
            },
            {
              "key": "helpLinkLabel",
              "max": 80
            },
            {
              "key": "helpLinkHref"
            }
          ],
          "items": null
        }
      ]
    }
  },
  "donateFolkTribalArt": {
    "title": "Donate: Indian Folk & Tribal Art",
    "path": "/donate/indian-folk-tribal-art",
    "sections": {
      "hero": {
        "isActive": true,
        "category": "Kala & Sanskriti",
        "title": "Indian Folk & Tribal Art",
        "subtitle": "Help keep knowledge of Indian folk and tribal art alive through cultural learning and participation.",
        "heroImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073056/site_pages/defaults/donate/missions/indian-folk-tribal-art-hero.webp",
        "heroImageAlt": "Indian Folk & Tribal Art – illustrative image"
      },
      "supportSection": {
        "isActive": true,
        "supportEyebrow": "Support this mission",
        "supportHeading": "Choose where your donation can help.",
        "supportNote": "Pick one activity and choose an amount that works for you.",
        "pointsLabel": "What your donation can support",
        "items": [
          {
            "title": "Artist-led workshops",
            "amount": "",
            "description": "Help learners practise folk and tribal art techniques with artists.",
            "point1": "Learning directly from practising artists",
            "point2": "Facilitated practice sessions",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073054/site_pages/defaults/donate/missions/indian-folk-tribal-art-1.webp",
            "imageAlt": "Artist-led workshops",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Traditional art materials",
            "amount": "",
            "description": "Support the materials used in hands-on learning and demonstrations.",
            "point1": "Artist tools and craft supplies",
            "point2": "Materials suited to traditional techniques",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073055/site_pages/defaults/donate/missions/indian-folk-tribal-art-2.webp",
            "imageAlt": "Traditional art materials",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Community demonstrations",
            "amount": "",
            "description": "Help bring artists and audiences together to share local art traditions.",
            "point1": "Demonstration space and setup",
            "point2": "Coordination for artists and visitors",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073056/site_pages/defaults/donate/missions/indian-folk-tribal-art-3.webp",
            "imageAlt": "Community demonstrations",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          }
        ]
      },
      "helpSection": {
        "isActive": true,
        "helpTitle": "Need help deciding?",
        "helpText": "Ask us about the mission or other ways to give.",
        "helpLinkLabel": "Ask the Trust",
        "helpLinkHref": "/contact"
      }
    },
    "seo": {
      "metaTitle": "Indian Folk & Tribal Art | Donate | Namo Gange Trust",
      "metaDescription": "Help keep knowledge of Indian folk and tribal art alive through cultural learning and participation.",
      "metaKeywords": "Indian Folk & Tribal Art, Kala & Sanskriti, Namo Gange Trust, donate",
      "canonicalUrl": "/donate/indian-folk-tribal-art",
      "ogTitle": "Indian Folk & Tribal Art | Donate | Namo Gange Trust",
      "ogDescription": "Help keep knowledge of Indian folk and tribal art alive through cultural learning and participation.",
      "ogImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073056/site_pages/defaults/donate/missions/indian-folk-tribal-art-hero.webp",
      "h1Tag": "Indian Folk & Tribal Art",
      "breadcrumbName": "Indian Folk & Tribal Art",
      "robotsIndex": true,
      "robotsFollow": true,
      "schemaMarkup": "",
      "canonicalTag": "",
      "openGraphTags": ""
    },
    "definition": {
      "key": "donateFolkTribalArt",
      "title": "Donate: Indian Folk & Tribal Art",
      "path": "/donate/indian-folk-tribal-art",
      "sections": [
        {
          "key": "hero",
          "name": "1. Hero Banner",
          "fields": [
            {
              "key": "category",
              "max": 80
            },
            {
              "key": "title",
              "required": true,
              "max": 120
            },
            {
              "key": "subtitle",
              "max": 400
            },
            {
              "key": "heroImage"
            },
            {
              "key": "heroImageAlt",
              "max": 200
            }
          ],
          "items": null
        },
        {
          "key": "supportSection",
          "name": "2. Support Activities",
          "fields": [
            {
              "key": "supportEyebrow",
              "max": 80
            },
            {
              "key": "supportHeading",
              "required": true,
              "max": 160
            },
            {
              "key": "supportNote",
              "max": 400
            },
            {
              "key": "pointsLabel",
              "max": 100
            }
          ],
          "items": {
            "label": "Activity card",
            "addLabel": "Add activity card",
            "canAdd": true,
            "max": 8,
            "fields": [
              {
                "key": "title",
                "required": true,
                "max": 120
              },
              {
                "key": "amount",
                "max": 20
              },
              {
                "key": "description",
                "max": 400
              },
              {
                "key": "point1",
                "max": 160
              },
              {
                "key": "point2",
                "max": 160
              },
              {
                "key": "point3",
                "max": 160
              },
              {
                "key": "point4",
                "max": 160
              },
              {
                "key": "image"
              },
              {
                "key": "imageAlt",
                "max": 200
              },
              {
                "key": "buttonLabel",
                "max": 60
              },
              {
                "key": "buttonHref"
              }
            ]
          }
        },
        {
          "key": "helpSection",
          "name": "3. Need Help Deciding",
          "fields": [
            {
              "key": "helpTitle",
              "max": 120
            },
            {
              "key": "helpText",
              "max": 300
            },
            {
              "key": "helpLinkLabel",
              "max": 80
            },
            {
              "key": "helpLinkHref"
            }
          ],
          "items": null
        }
      ]
    }
  },
  "donateBhagwatKatha": {
    "title": "Donate: Shrimad Bhagwat Katha",
    "path": "/donate/shrimad-bhagwat-katha",
    "sections": {
      "hero": {
        "isActive": true,
        "category": "Kala & Sanskriti",
        "title": "Shrimad Bhagwat Katha",
        "subtitle": "Help bring people together for Shrimad Bhagwat Katha and shared spiritual learning.",
        "heroImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073072/site_pages/defaults/donate/missions/shrimad-bhagwat-katha-hero.webp",
        "heroImageAlt": "Shrimad Bhagwat Katha – illustrative image"
      },
      "supportSection": {
        "isActive": true,
        "supportEyebrow": "Support this mission",
        "supportHeading": "Choose where your donation can help.",
        "supportNote": "Pick one activity and choose an amount that works for you.",
        "pointsLabel": "What your donation can support",
        "items": [
          {
            "title": "Community storytelling sessions",
            "amount": "",
            "description": "Help organise gatherings where people can learn through Shrimad Bhagwat Katha.",
            "point1": "Venue and session arrangements",
            "point2": "Support for community gatherings",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073070/site_pages/defaults/donate/missions/shrimad-bhagwat-katha-1.webp",
            "imageAlt": "Community storytelling sessions",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Reading and learning materials",
            "amount": "",
            "description": "Support shared reading materials and resources for participants.",
            "point1": "Copies of shared reading materials",
            "point2": "Learning resources for participants",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073071/site_pages/defaults/donate/missions/shrimad-bhagwat-katha-2.webp",
            "imageAlt": "Reading and learning materials",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Participant arrangements",
            "amount": "",
            "description": "Support basic seating, sound and on-site coordination for community gatherings.",
            "point1": "Basic seating and sound arrangements",
            "point2": "Volunteer coordination at the gathering",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073072/site_pages/defaults/donate/missions/shrimad-bhagwat-katha-3.webp",
            "imageAlt": "Participant arrangements",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          }
        ]
      },
      "helpSection": {
        "isActive": true,
        "helpTitle": "Need help deciding?",
        "helpText": "Ask us about the mission or other ways to give.",
        "helpLinkLabel": "Ask the Trust",
        "helpLinkHref": "/contact"
      }
    },
    "seo": {
      "metaTitle": "Shrimad Bhagwat Katha | Donate | Namo Gange Trust",
      "metaDescription": "Help bring people together for Shrimad Bhagwat Katha and shared spiritual learning.",
      "metaKeywords": "Shrimad Bhagwat Katha, Kala & Sanskriti, Namo Gange Trust, donate",
      "canonicalUrl": "/donate/shrimad-bhagwat-katha",
      "ogTitle": "Shrimad Bhagwat Katha | Donate | Namo Gange Trust",
      "ogDescription": "Help bring people together for Shrimad Bhagwat Katha and shared spiritual learning.",
      "ogImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073072/site_pages/defaults/donate/missions/shrimad-bhagwat-katha-hero.webp",
      "h1Tag": "Shrimad Bhagwat Katha",
      "breadcrumbName": "Shrimad Bhagwat Katha",
      "robotsIndex": true,
      "robotsFollow": true,
      "schemaMarkup": "",
      "canonicalTag": "",
      "openGraphTags": ""
    },
    "definition": {
      "key": "donateBhagwatKatha",
      "title": "Donate: Shrimad Bhagwat Katha",
      "path": "/donate/shrimad-bhagwat-katha",
      "sections": [
        {
          "key": "hero",
          "name": "1. Hero Banner",
          "fields": [
            {
              "key": "category",
              "max": 80
            },
            {
              "key": "title",
              "required": true,
              "max": 120
            },
            {
              "key": "subtitle",
              "max": 400
            },
            {
              "key": "heroImage"
            },
            {
              "key": "heroImageAlt",
              "max": 200
            }
          ],
          "items": null
        },
        {
          "key": "supportSection",
          "name": "2. Support Activities",
          "fields": [
            {
              "key": "supportEyebrow",
              "max": 80
            },
            {
              "key": "supportHeading",
              "required": true,
              "max": 160
            },
            {
              "key": "supportNote",
              "max": 400
            },
            {
              "key": "pointsLabel",
              "max": 100
            }
          ],
          "items": {
            "label": "Activity card",
            "addLabel": "Add activity card",
            "canAdd": true,
            "max": 8,
            "fields": [
              {
                "key": "title",
                "required": true,
                "max": 120
              },
              {
                "key": "amount",
                "max": 20
              },
              {
                "key": "description",
                "max": 400
              },
              {
                "key": "point1",
                "max": 160
              },
              {
                "key": "point2",
                "max": 160
              },
              {
                "key": "point3",
                "max": 160
              },
              {
                "key": "point4",
                "max": 160
              },
              {
                "key": "image"
              },
              {
                "key": "imageAlt",
                "max": 200
              },
              {
                "key": "buttonLabel",
                "max": 60
              },
              {
                "key": "buttonHref"
              }
            ]
          }
        },
        {
          "key": "helpSection",
          "name": "3. Need Help Deciding",
          "fields": [
            {
              "key": "helpTitle",
              "max": 120
            },
            {
              "key": "helpText",
              "max": 300
            },
            {
              "key": "helpLinkLabel",
              "max": 80
            },
            {
              "key": "helpLinkHref"
            }
          ],
          "items": null
        }
      ]
    }
  },
  "donateAnnSewa": {
    "title": "Donate: Ann Sewa",
    "path": "/donate/ann-sewa",
    "sections": {
      "hero": {
        "isActive": true,
        "category": "Food Relief",
        "title": "Ann Sewa",
        "subtitle": "Help households access essential dry rations such as rice, flour and pulses.",
        "heroImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073024/site_pages/defaults/donate/missions/ann-dry-rations-hero.webp",
        "heroImageAlt": "Ann Sewa volunteers handing over a dry ration kit"
      },
      "supportSection": {
        "isActive": true,
        "supportEyebrow": "Choose a Sewa",
        "supportHeading": "Help Put Food on the Table",
        "supportNote": "Choose an indicative contribution toward dry staples, household ration kits or a community distribution drive.",
        "pointsLabel": "What your donation can support",
        "items": [
          {
            "title": "Support Dry Grocery Staples",
            "amount": "501",
            "description": "Help provide uncooked rice, wheat flour and pulses for households to prepare at home.",
            "point1": "Rice, flour and pulses",
            "point2": "Packing supplies",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073025/site_pages/defaults/donate/missions/ann-dry-staples.webp",
            "imageAlt": "Dry rice and lentils being measured and packed into ration bags",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Support a Dry Ration Kit",
            "amount": "1100",
            "description": "Help provide a household with pantry staples such as rice, flour and pulses.",
            "point1": "Essential groceries",
            "point2": "Kit packing and distribution",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073026/site_pages/defaults/donate/missions/ann-ration-kits.webp",
            "imageAlt": "Volunteers filling ration bags with rice, flour and pulses",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Support a Community Ration Drive",
            "amount": "3100",
            "description": "Help volunteers organise and distribute packed dry ration kits to local households.",
            "point1": "Dry ration kit preparation",
            "point2": "Local distribution",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073025/site_pages/defaults/donate/missions/ann-ration-distribution.webp",
            "imageAlt": "Volunteers handing sealed dry ration kits to households at a distribution drive",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          }
        ]
      },
      "helpSection": {
        "isActive": true,
        "helpTitle": "Have a question about giving?",
        "helpText": "",
        "helpLinkLabel": "Contact the Trust",
        "helpLinkHref": "/contact"
      }
    },
    "seo": {
      "metaTitle": "Ann Sewa | Donate | Namo Gange Trust",
      "metaDescription": "Help households access essential dry rations such as rice, flour and pulses.",
      "metaKeywords": "Ann Sewa, Food Relief, Namo Gange Trust, donate",
      "canonicalUrl": "/donate/ann-sewa",
      "ogTitle": "Ann Sewa | Donate | Namo Gange Trust",
      "ogDescription": "Help households access essential dry rations such as rice, flour and pulses.",
      "ogImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073024/site_pages/defaults/donate/missions/ann-dry-rations-hero.webp",
      "h1Tag": "Ann Sewa",
      "breadcrumbName": "Ann Sewa",
      "robotsIndex": true,
      "robotsFollow": true,
      "schemaMarkup": "",
      "canonicalTag": "",
      "openGraphTags": ""
    },
    "definition": {
      "key": "donateAnnSewa",
      "title": "Donate: Ann Sewa",
      "path": "/donate/ann-sewa",
      "sections": [
        {
          "key": "hero",
          "name": "1. Hero Banner",
          "fields": [
            {
              "key": "category",
              "max": 80
            },
            {
              "key": "title",
              "required": true,
              "max": 120
            },
            {
              "key": "subtitle",
              "max": 400
            },
            {
              "key": "heroImage"
            },
            {
              "key": "heroImageAlt",
              "max": 200
            }
          ],
          "items": null
        },
        {
          "key": "supportSection",
          "name": "2. Support Activities",
          "fields": [
            {
              "key": "supportEyebrow",
              "max": 80
            },
            {
              "key": "supportHeading",
              "required": true,
              "max": 160
            },
            {
              "key": "supportNote",
              "max": 400
            },
            {
              "key": "pointsLabel",
              "max": 100
            }
          ],
          "items": {
            "label": "Activity card",
            "addLabel": "Add activity card",
            "canAdd": true,
            "max": 8,
            "fields": [
              {
                "key": "title",
                "required": true,
                "max": 120
              },
              {
                "key": "amount",
                "max": 20
              },
              {
                "key": "description",
                "max": 400
              },
              {
                "key": "point1",
                "max": 160
              },
              {
                "key": "point2",
                "max": 160
              },
              {
                "key": "point3",
                "max": 160
              },
              {
                "key": "point4",
                "max": 160
              },
              {
                "key": "image"
              },
              {
                "key": "imageAlt",
                "max": 200
              },
              {
                "key": "buttonLabel",
                "max": 60
              },
              {
                "key": "buttonHref"
              }
            ]
          }
        },
        {
          "key": "helpSection",
          "name": "3. Need Help Deciding",
          "fields": [
            {
              "key": "helpTitle",
              "max": 120
            },
            {
              "key": "helpText",
              "max": 300
            },
            {
              "key": "helpLinkLabel",
              "max": 80
            },
            {
              "key": "helpLinkHref"
            }
          ],
          "items": null
        }
      ]
    }
  },
  "donateMokshaSewa": {
    "title": "Donate: Moksha Sewa",
    "path": "/donate/moksha-sewa",
    "sections": {
      "hero": {
        "isActive": true,
        "category": "Last-Rites Assistance",
        "title": "Moksha Sewa",
        "subtitle": "Help families arrange dignified last rites and honour those who have no one to perform them.",
        "heroImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073064/site_pages/defaults/donate/missions/moksha-sewa-hero.webp",
        "heroImageAlt": "A Moksha Sewa volunteer comforting an elderly woman"
      },
      "supportSection": {
        "isActive": true,
        "supportEyebrow": "Choose a Sewa",
        "supportHeading": "Offer Sewa for a Sacred Farewell",
        "supportNote": "Help honour the departed with dignified last rites through Moksha Sewa.",
        "pointsLabel": "What your donation can support",
        "items": [
          {
            "title": "Support a Final Journey",
            "amount": "1100",
            "description": "Indicative contribution toward verified last-rites assistance and related programme needs.",
            "point1": "Case support",
            "point2": "Most needed",
            "point3": "Mission fund",
            "point4": "General support",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073062/site_pages/defaults/donate/missions/moksha-final-journey.webp",
            "imageAlt": "Moksha Sewa volunteers serving food at a ghat",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Last-Rites Assistance",
            "amount": "2100",
            "description": "Indicative contribution toward essential ritual materials and case-based support.",
            "point1": "Ritual support",
            "point2": "Guidance",
            "point3": "Materials",
            "point4": "Case care",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073063/site_pages/defaults/donate/missions/moksha-last-rites.webp",
            "imageAlt": "Moksha Sewa volunteers providing ritual materials to a family",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Transport Support",
            "amount": "5100",
            "description": "Indicative contribution toward ambulance or hearse-van coordination for verified cases.",
            "point1": "Readiness",
            "point2": "Transport care",
            "point3": "Helpline support",
            "point4": "Coordination",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073066/site_pages/defaults/donate/missions/moksha-transport.webp",
            "imageAlt": "Moksha Sewa volunteers coordinating transport beside a van",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Family Relief Support",
            "amount": "11000",
            "description": "Indicative contribution toward food, water and basic relief where verified need exists.",
            "point1": "Meal support",
            "point2": "Family relief",
            "point3": "Essentials",
            "point4": "Community care",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073062/site_pages/defaults/donate/missions/moksha-family-relief.webp",
            "imageAlt": "Moksha Sewa volunteers preparing a ceremonial space for a family",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          }
        ]
      },
      "postCremationSection": {
        "isActive": true,
        "supportEyebrow": "Post-Cremation Sewa",
        "supportHeading": "Honour the Departed with Sacred Rites",
        "supportNote": "Support rites for unclaimed individuals and families who cannot afford them.",
        "pointsLabel": "What your donation can support",
        "items": [
          {
            "title": "Asthi Sanchayan & Kalash Sewa",
            "amount": "",
            "description": "Help collect the ashes with care and place them in a sacred kalash.",
            "point1": "Ash collection",
            "point2": "Sacred kalash",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073060/site_pages/defaults/donate/missions/moksha-asthi-sanchayan.webp",
            "imageAlt": "A sacred kalash for Asthi Sanchayan",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Sacred Asthi Visarjan Sewa",
            "amount": "1100",
            "description": "Help carry out the sacred immersion of ashes in the Ganga.",
            "point1": "River immersion",
            "point2": "Prayers and guidance",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073061/site_pages/defaults/donate/missions/moksha-asthi-visarjan.webp",
            "imageAlt": "Sacred Asthi Visarjan on the Ganga",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Terahvin & Shanti Paath Sewa",
            "amount": "5100",
            "description": "Support the thirteenth-day prayers, havan and Brahmin Bhoj.",
            "point1": "Shanti Paath and havan",
            "point2": "Brahmin Bhoj",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073065/site_pages/defaults/donate/missions/moksha-shanti-paath.webp",
            "imageAlt": "Preparations for Shanti Paath and havan",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          },
          {
            "title": "Pind Daan & Tarpan Sewa",
            "amount": "3100",
            "description": "Help offer Pind Daan and Tarpan for those who have no one to perform these rites.",
            "point1": "Pind Daan offerings",
            "point2": "Tarpan prayers",
            "point3": "",
            "point4": "",
            "image": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073064/site_pages/defaults/donate/missions/moksha-pind-daan.webp",
            "imageAlt": "Offerings for Pind Daan and Tarpan",
            "buttonLabel": "Donate to this activity",
            "buttonHref": "/contact"
          }
        ]
      },
      "helpSection": {
        "isActive": true,
        "helpTitle": "Have a question about giving?",
        "helpText": "",
        "helpLinkLabel": "Contact the Trust",
        "helpLinkHref": "/contact"
      }
    },
    "seo": {
      "metaTitle": "Moksha Sewa | Donate | Namo Gange Trust",
      "metaDescription": "Help families arrange dignified last rites and honour those who have no one to perform them.",
      "metaKeywords": "Moksha Sewa, Last-Rites Assistance, Namo Gange Trust, donate",
      "canonicalUrl": "/donate/moksha-sewa",
      "ogTitle": "Moksha Sewa | Donate | Namo Gange Trust",
      "ogDescription": "Help families arrange dignified last rites and honour those who have no one to perform them.",
      "ogImage": "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797073064/site_pages/defaults/donate/missions/moksha-sewa-hero.webp",
      "h1Tag": "Moksha Sewa",
      "breadcrumbName": "Moksha Sewa",
      "robotsIndex": true,
      "robotsFollow": true,
      "schemaMarkup": "",
      "canonicalTag": "",
      "openGraphTags": ""
    },
    "definition": {
      "key": "donateMokshaSewa",
      "title": "Donate: Moksha Sewa",
      "path": "/donate/moksha-sewa",
      "sections": [
        {
          "key": "hero",
          "name": "1. Hero Banner",
          "fields": [
            {
              "key": "category",
              "max": 80
            },
            {
              "key": "title",
              "required": true,
              "max": 120
            },
            {
              "key": "subtitle",
              "max": 400
            },
            {
              "key": "heroImage"
            },
            {
              "key": "heroImageAlt",
              "max": 200
            }
          ],
          "items": null
        },
        {
          "key": "supportSection",
          "name": "2. Support Activities",
          "fields": [
            {
              "key": "supportEyebrow",
              "max": 80
            },
            {
              "key": "supportHeading",
              "required": true,
              "max": 160
            },
            {
              "key": "supportNote",
              "max": 400
            },
            {
              "key": "pointsLabel",
              "max": 100
            }
          ],
          "items": {
            "label": "Activity card",
            "addLabel": "Add activity card",
            "canAdd": true,
            "max": 8,
            "fields": [
              {
                "key": "title",
                "required": true,
                "max": 120
              },
              {
                "key": "amount",
                "max": 20
              },
              {
                "key": "description",
                "max": 400
              },
              {
                "key": "point1",
                "max": 160
              },
              {
                "key": "point2",
                "max": 160
              },
              {
                "key": "point3",
                "max": 160
              },
              {
                "key": "point4",
                "max": 160
              },
              {
                "key": "image"
              },
              {
                "key": "imageAlt",
                "max": 200
              },
              {
                "key": "buttonLabel",
                "max": 60
              },
              {
                "key": "buttonHref"
              }
            ]
          }
        },
        {
          "key": "postCremationSection",
          "name": "3. Post-Cremation Sewa",
          "fields": [
            {
              "key": "supportEyebrow",
              "max": 80
            },
            {
              "key": "supportHeading",
              "required": true,
              "max": 160
            },
            {
              "key": "supportNote",
              "max": 400
            },
            {
              "key": "pointsLabel",
              "max": 100
            }
          ],
          "items": {
            "label": "Activity card",
            "addLabel": "Add activity card",
            "canAdd": true,
            "max": 8,
            "fields": [
              {
                "key": "title",
                "required": true,
                "max": 120
              },
              {
                "key": "amount",
                "max": 20
              },
              {
                "key": "description",
                "max": 400
              },
              {
                "key": "point1",
                "max": 160
              },
              {
                "key": "point2",
                "max": 160
              },
              {
                "key": "point3",
                "max": 160
              },
              {
                "key": "point4",
                "max": 160
              },
              {
                "key": "image"
              },
              {
                "key": "imageAlt",
                "max": 200
              },
              {
                "key": "buttonLabel",
                "max": 60
              },
              {
                "key": "buttonHref"
              }
            ]
          }
        },
        {
          "key": "helpSection",
          "name": "4. Need Help Deciding",
          "fields": [
            {
              "key": "helpTitle",
              "max": 120
            },
            {
              "key": "helpText",
              "max": 300
            },
            {
              "key": "helpLinkLabel",
              "max": 80
            },
            {
              "key": "helpLinkHref"
            }
          ],
          "items": null
        }
      ]
    }
  }
};
